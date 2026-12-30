import uuid

import pytest

from app.models import MediaAsset
from app.services import media_service, message_service
from tests.integration.test_feed import post_clip
from tests.integration.test_submissions import (  # noqa: F401 - fixtures
    anyio_backend,
    authorization,
    create_draft,
    database_url,
    submission_api,
    upload_payload,
)

pytestmark = pytest.mark.anyio


async def inbox(client, user):
    response = await client.get("/api/v1/notifications", headers=authorization(user))
    assert response.status_code == 200, response.text
    return response.json()


async def unread(client, user):
    return [item["type"] for item in await inbox(client, user) if not item["is_read"]]


async def announce(sessions, asset_id):
    async with sessions.begin() as db:
        asset = await db.get(MediaAsset, uuid.UUID(asset_id))
        await message_service.announce_media(db, asset)


async def test_a_direct_clip_notifies_the_other_person(submission_api):  # noqa: F811
    client, sessions, users, _ = submission_api
    member, coach = users["member"], users["coach"]
    submission_id, asset_id = await post_clip(submission_api, "coach")
    await announce(sessions, asset_id)
    assert await unread(client, member) == ["CLIP_READY"]
    [received] = await inbox(client, coach)
    assert received["type"] == "CLIP_RECEIVED"
    assert received["actor_name"] == "Name of member"
    assert received["submission_id"] == submission_id
    assert received["submission_title"] == "Smash"

    detail = await client.get(
        f"/api/v1/submissions/{submission_id}", headers=authorization(member)
    )
    chat = f"/api/v1/conversations/{detail.json()['conversation_id']}/messages"
    for content in ("One", "Two"):
        sent = await client.post(chat, headers=authorization(coach), json={"content": content})
        assert sent.status_code == 201
    review = {"feedback": "Good", "annotations": []}
    created = await client.post(
        "/api/v1/reviews",
        headers=authorization(coach),
        json={"submission_id": submission_id, **review},
    )
    assert created.status_code == 201
    updated = await client.put(
        f"/api/v1/reviews/{submission_id}", headers=authorization(coach), json=review
    )
    assert updated.status_code == 200

    # Newest first, two messages in one entry, nothing about one's own actions.
    assert await unread(client, member) == [
        "REVIEW_UPDATED",
        "REVIEW_SUBMITTED",
        "MESSAGE",
        "CLIP_READY",
    ]
    assert await unread(client, coach) == ["CLIP_RECEIVED"]
    assert await inbox(client, users["other_member"]) == []


async def test_claiming_and_giving_back_a_feed_clip(submission_api):  # noqa: F811
    client, sessions, users, _ = submission_api
    member, coach = users["member"], users["coach"]
    submission_id, asset_id = await post_clip(submission_api)
    await announce(sessions, asset_id)
    url = f"/api/v1/feed/{submission_id}/claim"
    claimed = await client.post(url, headers=authorization(coach))
    assert claimed.status_code == 200
    chat = f"/api/v1/conversations/{claimed.json()['conversation_id']}/messages"
    await client.post(chat, headers=authorization(member), json={"content": "Hello"})
    assert await unread(client, coach) == ["MESSAGE"]

    assert (await client.delete(url, headers=authorization(coach))).status_code == 204
    # The coach can no longer open the clip, so nothing may still point to it.
    assert await inbox(client, coach) == []
    assert await unread(client, member) == ["CLIP_RELEASED", "CLIP_CLAIMED", "CLIP_READY"]
    # Writing in the closed chat still works and tells nobody.
    late = await client.post(chat, headers=authorization(member), json={"content": "Bye"})
    assert late.status_code == 201
    assert await inbox(client, coach) == []


async def test_a_failed_clip_notifies_only_its_member(submission_api):  # noqa: F811
    client, sessions, users, _ = submission_api
    draft = await create_draft(client, users)
    ticket = await client.post(
        "/api/v1/media/request-upload",
        headers=authorization(users["member"]),
        json=upload_payload(draft["id"]),
    )
    async with sessions.begin() as db:
        asset = await media_service.reject_upload(
            db, storage_key=ticket.json()["storage_key"], detail="Too big"
        )
        await message_service.announce_media(db, asset)
    assert await unread(client, users["member"]) == ["CLIP_FAILED"]
    assert await inbox(client, users["coach"]) == []


async def test_only_the_owner_marks_notifications_read(submission_api):  # noqa: F811
    client, sessions, users, _ = submission_api
    member = users["member"]
    _, asset_id = await post_clip(submission_api, "coach")
    await announce(sessions, asset_id)
    payload = {"ids": [item["id"] for item in await inbox(client, member)]}
    for name, still_unread in (("coach", ["CLIP_READY"]), ("member", [])):
        response = await client.post(
            "/api/v1/notifications/read", headers=authorization(users[name]), json=payload
        )
        assert response.status_code == 204
        assert await unread(client, member) == still_unread
    assert len(await inbox(client, member)) == 1
    # Read entries are history: a new event adds to them.
    await announce(sessions, asset_id)
    assert len(await inbox(client, member)) == 2
    assert (await client.get("/api/v1/notifications")).status_code == 401
    assert (await client.post("/api/v1/notifications/read", json=payload)).status_code == 401


async def test_a_coach_is_told_once_about_approval_and_the_badge(submission_api):  # noqa: F811
    client, _, users, _ = submission_api
    coach, admin = users["unapproved"], authorization(users["admin"])
    for step, expected in (
        ("approve", ["COACH_APPROVED"]),
        ("verify", ["COACH_VERIFIED", "COACH_APPROVED"]),
    ):
        for _ in range(2):
            response = await client.post(f"/api/v1/coaches/{coach.id}/{step}", headers=admin)
            assert response.status_code == 204
            entries = await inbox(client, coach)
            assert [item["type"] for item in entries] == expected
        assert entries[0]["submission_id"] is None
        await client.post(
            "/api/v1/notifications/read",
            headers=authorization(coach),
            json={"ids": [item["id"] for item in entries]},
        )
