import asyncio
import uuid

import pytest
from sqlalchemy import select

from app.models import Conversation, MediaAsset, Message, MessageType, User
from app.services import media_service, message_service
from tests.integration.test_submissions import (  # noqa: F401 - fixtures
    anyio_backend,
    authorization,
    database_url,
    submission_api,
    upload_payload,
)

pytestmark = pytest.mark.anyio


async def post_clip(api, coach=None, *, ready=True, sport=None):
    """Returns (submission id, asset id)."""
    client, sessions, users, storage = api
    storage.create_presigned_get.return_value = "https://storage.example/signed"
    member = authorization(users["member"])
    draft = await client.post(
        "/api/v1/submissions",
        headers=member,
        json={
            "coach_id": str(users[coach].id) if coach else None,
            "title": "Smash",
            "sport": sport,
        },
    )
    assert draft.status_code == 201, draft.text
    submission_id = draft.json()["id"]
    ticket = (
        await client.post(
            "/api/v1/media/request-upload", headers=member, json=upload_payload(submission_id)
        )
    ).json()
    asset_id = uuid.UUID(ticket["asset_id"])
    prefix = f"derived/{users['member'].id}/{asset_id}"
    async with sessions.begin() as db:
        await media_service.mark_uploaded(db, storage_key=ticket["storage_key"], size_bytes=1)
        if ready:
            await media_service.mark_ready(
                db,
                asset_id=asset_id,
                playback_key=f"{prefix}/hls/index.m3u8",
                thumbnail_key=f"{prefix}/thumb.jpg",
                duration_seconds=12,
            )
    return submission_id, str(asset_id)


async def feed_ids(client, user, **params):
    response = await client.get("/api/v1/feed", headers=authorization(user), params=params)
    assert response.status_code == 200, response.text
    return [item["submission_id"] for item in response.json()]


async def test_everyone_watches_ready_clips_without_a_coach(submission_api):  # noqa: F811
    client, _, users, _ = submission_api
    submission_id, asset_id = await post_clip(submission_api)
    _, private_asset = await post_clip(submission_api, "coach")
    _, unready_asset = await post_clip(submission_api, ready=False)

    for name in ("member", "other_member", "coach", "unapproved", "admin"):
        headers = authorization(users[name])
        assert await feed_ids(client, users[name]) == [submission_id]
        play = await client.get(f"/api/v1/media/{asset_id}/play", headers=headers)
        assert play.status_code == 200

    stranger = authorization(users["other_member"])
    for hidden in (private_asset, unready_asset):
        play = await client.get(f"/api/v1/media/{hidden}/play", headers=stranger)
        assert play.status_code == 404
    # Watching does not open the submission or its chat.
    detail = await client.get(f"/api/v1/submissions/{submission_id}", headers=stranger)
    assert detail.status_code == 404
    item = (await client.get("/api/v1/feed", headers=stranger)).json()[0]
    assert item["member_name"] == "Name of member"
    assert item["thumbnail_url"] == "https://storage.example/signed"


async def test_clips_of_a_deactivated_member_leave_the_feed(submission_api):  # noqa: F811
    client, sessions, users, _ = submission_api
    submission_id, asset_id = await post_clip(submission_api)
    async with sessions.begin() as db:
        (await db.get(User, users["member"].id)).is_active = False
    coach = authorization(users["coach"])
    assert await feed_ids(client, users["coach"]) == []
    assert (await client.get(f"/api/v1/media/{asset_id}/play", headers=coach)).status_code == 404
    claim = await client.post(f"/api/v1/feed/{submission_id}/claim", headers=coach)
    assert claim.status_code == 404


async def test_one_coach_wins_and_the_reviewed_clip_stays_public(submission_api):  # noqa: F811
    client, sessions, users, _ = submission_api
    submission_id, asset_id = await post_clip(submission_api)
    url = f"/api/v1/feed/{submission_id}/claim"
    unapproved = await client.post(url, headers=authorization(users["unapproved"]))
    assert unapproved.status_code == 403

    names = ("coach", "other_coach")
    responses = await asyncio.gather(
        *(client.post(url, headers=authorization(users[name])) for name in names)
    )
    assert sorted(r.status_code for r in responses) == [200, 404]
    results = dict(zip(names, responses))
    winner = next(name for name in names if results[name].status_code == 200)
    loser = next(name for name in names if name != winner)
    claimed = results[winner].json()
    assert claimed["coach_id"] == str(users[winner].id)
    assert claimed["coach_name"] == f"Name of {winner}"

    for name, status in ((winner, 200), ("member", 200), (loser, 404), ("other_member", 404)):
        headers = authorization(users[name])
        play = await client.get(f"/api/v1/media/{asset_id}/play", headers=headers)
        assert play.status_code == 200
        for path in (
            f"/api/v1/submissions/{submission_id}",
            f"/api/v1/conversations/{claimed['conversation_id']}/messages",
        ):
            assert (await client.get(path, headers=headers)).status_code == status, (name, path)
    async with sessions() as db:
        conversation = await db.get(Conversation, uuid.UUID(claimed["conversation_id"]))
        assert conversation.coach_id == users[winner].id
        message = await db.scalar(select(Message))
        assert message.type == MessageType.SYSTEM
        assert message.content == f"Name of {winner} picked this clip from the feed."

    review = await client.post(
        "/api/v1/reviews",
        headers=authorization(users[winner]),
        json={"submission_id": submission_id, "feedback": "Good", "annotations": []},
    )
    assert review.status_code == 201

    viewer = users["other_member"]
    headers = authorization(viewer)
    assert await feed_ids(client, viewer, waiting=True) == []
    item = (await client.get("/api/v1/feed", headers=headers)).json()[0]
    assert (item["status"], item["coach_name"]) == ("REVIEWED", f"Name of {winner}")
    play = await client.get(f"/api/v1/media/{asset_id}/play", headers=headers)
    assert play.status_code == 200
    # The clip is public, the feedback is not.
    hidden = await client.get(f"/api/v1/reviews/{submission_id}", headers=headers)
    assert hidden.status_code == 404
    release = await client.delete(url, headers=authorization(users[winner]))
    assert release.status_code == 404


async def test_only_the_member_can_make_a_feed_clip_private(submission_api):  # noqa: F811
    client, _, users, _ = submission_api
    submission_id, asset_id = await post_clip(submission_api)
    sent_id, _ = await post_clip(submission_api, "coach")
    url = f"/api/v1/submissions/{submission_id}"
    claim_url = f"/api/v1/feed/{submission_id}/claim"
    member, stranger, coach = (
        authorization(users[name]) for name in ("member", "other_member", "coach")
    )

    async def set_public(value, headers=member, path=url):
        return (await client.patch(path, headers=headers, json={"is_public": value})).status_code

    async def play(headers):
        return (await client.get(f"/api/v1/media/{asset_id}/play", headers=headers)).status_code

    assert await set_public(False, stranger) == 404
    # A clip sent to one coach can never be made public.
    assert await set_public(True, path=f"/api/v1/submissions/{sent_id}") == 404
    ticket = (await client.get(f"/api/v1/media/{asset_id}/play", headers=stranger)).json()
    segment = ticket["segment_url_template"].replace("{segment}", "seg_000.ts")

    assert await set_public(False) == 200
    assert await feed_ids(client, users["other_member"]) == []
    assert [await play(headers) for headers in (stranger, coach, member)] == [404, 404, 200]
    # A viewer who is already watching is cut off too.
    assert (await client.get(segment)).status_code == 404
    assert (await client.post(claim_url, headers=coach)).status_code == 404

    assert await set_public(True) == 200
    assert (await client.post(claim_url, headers=coach)).status_code == 200
    assert await set_public(False) == 200
    assert [await play(headers) for headers in (stranger, coach, member)] == [404, 200, 200]
    # Released while private, it does not come back to the feed.
    assert (await client.delete(claim_url, headers=coach)).status_code == 204
    assert await feed_ids(client, users["other_member"]) == []
    chat = (await client.get(url, headers=member)).json()["conversation_id"]
    messages = await client.get(f"/api/v1/conversations/{chat}/messages", headers=member)
    assert messages.json()[0]["content"] == "Name of coach gave this clip back."


async def test_a_released_clip_can_be_claimed_again_with_a_new_chat(submission_api):  # noqa: F811
    client, _, users, _ = submission_api
    submission_id, _ = await post_clip(submission_api)
    sent_id, _ = await post_clip(submission_api, "coach")
    url = f"/api/v1/feed/{submission_id}/claim"
    member, coach, other = (
        authorization(users[name]) for name in ("member", "coach", "other_coach")
    )
    old_chat = (await client.post(url, headers=coach)).json()["conversation_id"]
    old_messages = f"/api/v1/conversations/{old_chat}/messages"
    told = await client.post(old_messages, headers=member, json={"content": "Between us"})
    assert told.status_code == 201

    assert (await client.delete(url, headers=other)).status_code == 404
    sent = await client.delete(f"/api/v1/feed/{sent_id}/claim", headers=coach)
    assert sent.status_code == 404
    assert (await client.delete(url, headers=coach)).status_code == 204
    assert (await client.delete(url, headers=coach)).status_code == 404
    for path in (f"/api/v1/submissions/{submission_id}", old_messages):
        assert (await client.get(path, headers=coach)).status_code == 404
    assert await feed_ids(client, users["other_coach"], waiting=True) == [submission_id]

    new_chat = (await client.post(url, headers=other)).json()["conversation_id"]
    assert (await client.get(old_messages, headers=other)).status_code == 404
    messages = await client.get(f"/api/v1/conversations/{new_chat}/messages", headers=other)
    assert [message["content"] for message in messages.json()] == [
        "Name of coach gave this clip back. Another coach can pick it from the feed.",
        "Name of other_coach picked this clip from the feed.",
    ]


@pytest.mark.parametrize("coach,ready", [("coach", True), (None, False)])
async def test_only_feed_clips_can_be_claimed(submission_api, coach, ready):  # noqa: F811
    client, _, users, _ = submission_api
    submission_id, _ = await post_clip(submission_api, coach, ready=ready)
    response = await client.post(
        f"/api/v1/feed/{submission_id}/claim", headers=authorization(users["other_coach"])
    )
    assert response.status_code == 404


async def test_the_coach_choice_cannot_be_left_out(submission_api):  # noqa: F811
    client, _, users, _ = submission_api
    response = await client.post(
        "/api/v1/submissions", headers=authorization(users["member"]), json={"title": "Smash"}
    )
    assert response.status_code == 422


async def test_member_edits_a_submission(submission_api):  # noqa: F811
    client, _, users, _ = submission_api
    submission_id, _ = await post_clip(submission_api, "coach")
    url = f"/api/v1/submissions/{submission_id}"
    change = {"title": " Drop ", "sport": "GYM"}
    for name, status in (("other_member", 404), ("coach", 403), ("member", 200)):
        response = await client.patch(url, headers=authorization(users[name]), json=change)
        assert response.status_code == status
    assert (response.json()["title"], response.json()["sport"]) == ("Drop", "GYM")
    member = authorization(users["member"])
    for change, status in (({"title": " "}, 422), ({}, 422), ({"is_public": True}, 404)):
        assert (await client.patch(url, headers=member, json=change)).status_code == status


async def test_member_deletes_a_submission_with_everything_in_it(submission_api):  # noqa: F811
    client, sessions, users, storage = submission_api
    submission_id, asset_id = await post_clip(submission_api)
    kept, _ = await post_clip(submission_api, "coach")
    async with sessions.begin() as db:  # As the status consumer does.
        await message_service.announce_media(db, await db.get(MediaAsset, uuid.UUID(asset_id)))
    url = f"/api/v1/submissions/{submission_id}"
    member, coach = authorization(users["member"]), authorization(users["coach"])
    claim = f"/api/v1/feed/{submission_id}/claim"
    # Given back once, so there is an older chat too.
    assert (await client.post(claim, headers=coach)).status_code == 200
    assert (await client.delete(claim, headers=coach)).status_code == 204
    assert (await client.post(claim, headers=coach)).status_code == 200
    review = {"submission_id": submission_id, "feedback": "Good", "annotations": []}
    assert (await client.post("/api/v1/reviews", headers=coach, json=review)).status_code == 201
    comment = await client.post(
        f"/api/v1/feed/{submission_id}/comments", headers=coach, json={"content": "Nice"}
    )
    assert comment.status_code < 300, comment.text

    for name, status in (("other_member", 404), ("coach", 403)):
        response = await client.delete(url, headers=authorization(users[name]))
        assert response.status_code == status
    storage.delete_object.assert_not_awaited()

    storage.delete_prefix.side_effect = RuntimeError("storage down")
    assert (await client.delete(url, headers=member)).status_code == 500
    assert (await client.get(url, headers=member)).status_code == 200

    storage.delete_prefix.side_effect = None
    assert (await client.delete(url, headers=member)).status_code == 204
    owner = users["member"].id
    storage.delete_object.assert_awaited_with(f"media/{owner}/{asset_id}/source.mp4")
    storage.delete_prefix.assert_awaited_with(f"derived/{owner}/{asset_id}/")
    for path in (url, f"/api/v1/media/{asset_id}/play"):
        assert (await client.get(path, headers=member)).status_code == 404
    assert (await client.get(f"/api/v1/submissions/{kept}", headers=member)).status_code == 200
    async with sessions() as db:
        assert len((await db.scalars(select(Conversation.id))).all()) == 1


async def test_delete_waits_for_the_worker(submission_api):  # noqa: F811
    client, _, users, storage = submission_api
    submission_id, _ = await post_clip(submission_api, ready=False)
    response = await client.delete(
        f"/api/v1/submissions/{submission_id}", headers=authorization(users["member"])
    )
    assert response.status_code == 409
    storage.delete_object.assert_not_awaited()
