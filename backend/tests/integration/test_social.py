import uuid

import pytest

from app.core.config import settings
from app.core.storage import ObjectMeta
from app.models import CoachProfile, User
from tests.integration.test_feed import feed_ids, post_clip
from tests.integration.test_people import review
from tests.integration.test_submissions import (  # noqa: F401 - fixtures
    anyio_backend,
    authorization,
    database_url,
    submission_api,
)

pytestmark = pytest.mark.anyio


async def call(api, name, method, path, status=204, **json):
    client, _, users, _ = api
    response = await client.request(
        method, f"/api/v1{path}", headers=authorization(users[name]), json=json or None
    )
    assert response.status_code == status, response.text
    return response.json() if response.content else None


async def comment(api, name, clip, content, status=204, **extra):
    return await call(
        api, name, "POST", f"/feed/{clip}/comments", status, content=content, **extra
    )


async def told(api, name):
    items = await call(api, name, "GET", "/notifications", 200)
    social = ("CLIP_COMMENTED", "COMMENT_REPLIED", "NEW_FOLLOWER")
    return [(item["type"], item["actor_name"]) for item in items if item["type"] in social]


async def test_comments_have_one_level_of_replies_and_tell_people(submission_api):  # noqa: F811
    api = submission_api
    clip, _ = await post_clip(api)
    other_clip, _ = await post_clip(api)
    comments = f"/feed/{clip}/comments"
    await comment(api, "coach", clip, "  Nice height  ")
    [top] = await call(api, "member", "GET", comments, 200)
    assert (top["content"], top["author"]["role"]) == ("Nice height", "COACH")
    assert await told(api, "member") == [("CLIP_COMMENTED", "Name of coach")]

    await comment(api, "other_member", clip, "Agreed", parent_id=top["id"])
    await comment(api, "member", clip, "Thanks", parent_id=top["id"])
    await comment(api, "unapproved", clip, "Hello")
    newest, top = await call(api, "admin", "GET", comments, 200)
    # No label and no profile link for a coach nobody has checked.
    assert (newest["content"], newest["author"]["role"]) == ("Hello", None)
    assert [reply["content"] for reply in top["replies"]] == ["Agreed", "Thanks"]
    assert await told(api, "coach") == [("COMMENT_REPLIED", "Name of member")]
    assert (await call(api, "coach", "GET", f"/feed/{clip}", 200))["comment_count"] == 4

    # Not a reply to a reply, nor to a comment on another clip.
    reply_id = top["replies"][0]["id"]
    await comment(api, "coach", clip, "Deeper", 404, parent_id=reply_id)
    await comment(api, "coach", other_clip, "Elsewhere", 404, parent_id=top["id"])
    await comment(api, "coach", clip, "   ", 422)

    # The author, the clip's member and admins delete; replies go with their comment.
    await call(api, "coach", "DELETE", f"/comments/{newest['id']}", 404)
    await call(api, "other_member", "DELETE", f"/comments/{reply_id}")
    await call(api, "member", "DELETE", f"/comments/{top['id']}")
    await call(api, "admin", "DELETE", f"/comments/{newest['id']}")
    assert await call(api, "coach", "GET", comments, 200) == []


async def test_private_and_direct_clips_are_closed_to_others(submission_api):  # noqa: F811
    api = submission_api
    clip, _ = await post_clip(api)
    direct, _ = await post_clip(api, "coach")
    await comment(api, "coach", clip, "Before")
    [item] = await call(api, "coach", "GET", f"/feed/{clip}/comments", 200)
    await call(api, "member", "PATCH", f"/submissions/{clip}", 200, is_public=False)
    for hidden in (clip, direct):
        await call(api, "coach", "GET", f"/feed/{hidden}", 404)
        await call(api, "coach", "GET", f"/feed/{hidden}/comments", 404)
        await call(api, "coach", "PUT", f"/feed/{hidden}/helpful", 404)
        await comment(api, "coach", hidden, "After", 404)
    await call(api, "coach", "PUT", f"/comments/{item['id']}/helpful", 404)
    assert (await call(api, "member", "GET", f"/feed/{clip}", 200))["comment_count"] == 1


async def test_deactivated_people_leave_the_comments(submission_api):  # noqa: F811
    api = submission_api
    _, sessions, users, _ = api
    clip, _ = await post_clip(api)
    await comment(api, "other_member", clip, "Gone")
    [gone] = await call(api, "member", "GET", f"/feed/{clip}/comments", 200)
    await comment(api, "coach", clip, "Gone too", parent_id=gone["id"])
    await comment(api, "coach", clip, "Stays")
    async with sessions.begin() as db:
        (await db.get(User, users["other_member"].id)).is_active = False
    [stays] = await call(api, "member", "GET", f"/feed/{clip}/comments", 200)
    assert stays["content"] == "Stays"
    assert (await call(api, "member", "GET", f"/feed/{clip}", 200))["comment_count"] == 1


async def test_one_helpful_vote_per_person(submission_api):  # noqa: F811
    api = submission_api
    clip, _ = await post_clip(api)
    await comment(api, "coach", clip, "Nice")
    [item] = await call(api, "coach", "GET", f"/feed/{clip}/comments", 200)

    async def votes(name):
        [listed] = await call(api, name, "GET", "/feed", 200)
        [item] = await call(api, name, "GET", f"/feed/{clip}/comments", 200)
        return [(x["helpful_count"], x["is_helpful"]) for x in (listed, item)]

    for path in (f"/feed/{clip}/helpful", f"/comments/{item['id']}/helpful"):
        for name in ("coach", "coach", "other_member"):
            await call(api, name, "PUT", path)
    assert await votes("coach") == [(2, True), (2, True)]
    assert await votes("member") == [(2, False), (2, False)]
    for path in (f"/feed/{clip}/helpful", f"/comments/{item['id']}/helpful"):
        for _ in range(2):
            await call(api, "coach", "DELETE", path)
    assert await votes("coach") == [(1, False), (1, False)]
    await call(api, "coach", "PUT", f"/comments/{uuid.uuid4()}/helpful", 404)


async def test_follow_filters_the_feed_and_tells_the_person(submission_api):  # noqa: F811
    api = submission_api
    client, sessions, users, _ = api
    clip, _ = await post_clip(api)
    viewer = users["other_member"]
    follow = {name: f"/people/{users[name].id}/follow" for name in users}
    assert await feed_ids(client, viewer, following=True) == []
    for _ in range(2):
        await call(api, "other_member", "PUT", follow["member"])
    await call(api, "coach", "PUT", follow["member"])
    assert await feed_ids(client, viewer, following=True) == [clip]
    # Each follower is told apart, and only once.
    assert await told(api, "member") == [
        ("NEW_FOLLOWER", "Name of coach"),
        ("NEW_FOLLOWER", "Name of other_member"),
    ]
    person = await call(api, "other_member", "GET", f"/people/{users['member'].id}", 200)
    assert person["is_following"] is True
    await call(api, "other_member", "DELETE", follow["member"])
    assert await feed_ids(client, viewer, following=True) == []
    assert await told(api, "member") == [("NEW_FOLLOWER", "Name of coach")]

    # Following a coach brings the clips they reviewed, not those they only picked.
    await call(api, "other_member", "PUT", follow["coach"])
    await call(api, "coach", "POST", f"/feed/{clip}/claim", 200)
    assert await feed_ids(client, viewer, following=True) == []
    await review(client, users["coach"], clip)
    assert await feed_ids(client, viewer, following=True) == [clip]

    await call(api, "member", "PUT", follow["member"], 422)
    await call(api, "member", "PUT", follow["unapproved"], 404)
    await call(api, "member", "PUT", follow["admin"], 404)
    # These followers have no profile the notification could lead to.
    async with sessions.begin() as db:
        db.add(CoachProfile(user_id=users["unapproved"].id))
    for name in ("admin", "unapproved"):
        await call(api, name, "PUT", follow["coach"])
    assert await told(api, "coach") == [("NEW_FOLLOWER", "Name of other_member")]


async def test_sport_tags_filter_the_feed(submission_api):  # noqa: F811
    api = submission_api
    client, _, users, _ = api
    untagged, _ = await post_clip(api)
    gym, _ = await post_clip(api, sport="GYM")
    assert await feed_ids(client, users["coach"], sport="GYM") == [gym]
    assert await feed_ids(client, users["coach"], sport="BADMINTON") == []
    assert await feed_ids(client, users["coach"]) == [gym, untagged]
    assert (await call(api, "coach", "GET", f"/feed/{gym}", 200))["sport"] == "GYM"
    await call(api, "coach", "GET", "/feed?sport=CHESS", 422)


async def test_avatar_is_used_only_once_uploaded(submission_api):  # noqa: F811
    api = submission_api
    users, storage = api[2], api[3]
    storage.create_presigned_get.return_value = "https://storage.example/photo"
    me = "/users/me/avatar"
    await call(api, "member", "POST", me, 422, size_bytes=512 * 1024 + 1)
    first = await call(api, "member", "POST", me, 201, size_bytes=1000)
    key = f"avatars/{users['member'].id}/{first['avatar_id']}.jpg"
    assert storage.create_presigned_put.await_args.args[:2] == (key, "image/jpeg")
    assert storage.create_presigned_put.await_args.kwargs == {"size_bytes": 1000}

    storage.head_object.return_value = None
    await call(api, "member", "PUT", me, 409, avatar_id=first["avatar_id"])
    assert (await call(api, "member", "GET", "/users/me", 200))["avatar_url"] is None
    storage.head_object.return_value = ObjectMeta(key=key, size=1000, content_type="image/jpeg")
    for _ in range(2):  # A repeated request must not delete the photo in use.
        await call(api, "member", "PUT", me, avatar_id=first["avatar_id"])
    storage.delete_object.assert_not_awaited()
    clip, _ = await post_clip(api)
    storage.create_presigned_get.return_value = "https://storage.example/photo"
    await comment(api, "member", clip, "Mine")
    [item] = await call(api, "coach", "GET", f"/feed/{clip}/comments", 200)
    seen = (
        (await call(api, "member", "GET", "/users/me", 200))["avatar_url"],
        (await call(api, "coach", "GET", f"/people/{users['member'].id}", 200))["avatar_url"],
        (await call(api, "coach", "GET", f"/feed/{clip}", 200))["member_avatar_url"],
        item["author"]["avatar_url"],
    )
    assert set(seen) == {"https://storage.example/photo"}

    second = await call(api, "member", "POST", me, 201, size_bytes=1000)
    await call(api, "member", "PUT", me, avatar_id=second["avatar_id"])
    storage.delete_object.assert_awaited_once_with(key)
    await call(api, "member", "DELETE", me)
    assert storage.delete_object.await_count == 2
    assert (await call(api, "member", "GET", "/users/me", 200))["avatar_url"] is None


async def test_comments_and_follows_are_rate_limited(submission_api, monkeypatch):  # noqa: F811
    api = submission_api
    clip, _ = await post_clip(api)
    monkeypatch.setattr(settings, "RATE_LIMIT_SOCIAL_PER_USER", 1)
    follow = f"/people/{api[2]['coach'].id}/follow"
    await comment(api, "member", clip, "One")
    await comment(api, "member", clip, "Two", 429)
    await call(api, "member", "PUT", follow)
    await call(api, "member", "PUT", follow, 429)
    await call(api, "member", "DELETE", follow)


async def reviewed_clip(api):
    clip, _ = await post_clip(api)
    await call(api, "coach", "POST", f"/feed/{clip}/claim", 200)
    await review(api[0], api[2]["coach"], clip)
    return clip


async def test_member_shares_and_unshares_a_review(submission_api):  # noqa: F811
    api = submission_api
    client, sessions, users, _ = api
    clip = await reviewed_clip(api)
    newer = await reviewed_clip(api)
    direct, _ = await post_clip(api, "coach")
    await review(client, users["coach"], direct)
    note = {"timestamp_seconds": 1.5, "content": "Elbow"}
    note["shapes"] = [{"tool": "line", "points": [[0, 0], [1, 1]]}]
    await call(api, "coach", "PUT", f"/reviews/{clip}", 200, feedback="Good", annotations=[note])
    path = f"/submissions/{clip}"

    await call(api, "other_member", "GET", f"/reviews/{clip}", 404)
    await call(api, "coach", "PATCH", path, 403, is_review_public=True)
    await call(api, "other_member", "PATCH", path, 404, is_review_public=True)
    await call(api, "member", "PATCH", f"/submissions/{direct}", 404, is_review_public=True)
    await call(api, "member", "PATCH", path, 422, is_review_public=None)
    await call(api, "member", "PATCH", path, 422, is_public=False, is_review_public=True)
    changed = await call(api, "member", "PATCH", path, 200, is_review_public=True)
    assert (changed["is_public"], changed["is_review_public"]) == (True, True)

    shared = await call(api, "other_member", "GET", f"/reviews/{clip}", 200)
    assert shared["annotations"][0]["content"] == "Elbow"
    assert shared["annotations"][0]["shapes"][0]["tool"] == "line"
    assert (await call(api, "other_member", "GET", f"/feed/{clip}", 200))["is_review_public"]
    # The submission stays closed, and so do the other reviews.
    await call(api, "other_member", "GET", path, 404)
    await call(api, "other_member", "GET", f"/reviews/{newer}", 404)
    # A coach's profile starts with the shared reviews; a member's keeps the newest first.
    viewer = users["other_member"]
    assert await feed_ids(client, viewer, person_id=str(users["coach"].id)) == [clip, newer]
    assert await feed_ids(client, viewer, person_id=str(users["member"].id)) == [newer, clip]

    # Hiding the clip hides the review, and showing the clip again does not bring it back.
    await call(api, "member", "PATCH", path, 200, is_public=False)
    await call(api, "other_member", "GET", f"/reviews/{clip}", 404)
    await call(api, "member", "PATCH", path, 404, is_review_public=True)
    await call(api, "member", "PATCH", path, 200, is_public=True)
    await call(api, "other_member", "GET", f"/reviews/{clip}", 404)
    await call(api, "member", "PATCH", path, 200, is_review_public=True)
    async with sessions.begin() as db:
        (await db.get(User, users["member"].id)).is_active = False
    await call(api, "other_member", "GET", f"/reviews/{clip}", 404)


async def test_a_review_shared_before_it_is_written(submission_api):  # noqa: F811
    api = submission_api
    clip, _ = await post_clip(api)
    await call(api, "member", "PATCH", f"/submissions/{clip}", 200, is_review_public=True)
    # Nothing to read yet, but the coach who picks the clip can see the choice.
    assert not (await call(api, "other_member", "GET", f"/feed/{clip}", 200))["is_review_public"]
    await call(api, "other_member", "GET", f"/reviews/{clip}", 404)
    assert (await call(api, "coach", "POST", f"/feed/{clip}/claim", 200))["is_review_public"]
    await review(api[0], api[2]["coach"], clip)
    await call(api, "other_member", "GET", f"/reviews/{clip}", 200)


async def test_member_pins_a_before_and_after(submission_api):  # noqa: F811
    api = submission_api
    old, _ = await post_clip(api)
    new, _ = await post_clip(api)
    direct, _ = await post_clip(api, "coach")
    mine, shown = "/users/me/progress", f"/people/{api[2]['member'].id}/progress"

    async def pair(name):
        return [item["submission_id"] for item in await call(api, name, "GET", shown, 200)]

    assert await pair("coach") == []
    await call(api, "member", "PUT", mine, 422, before_id=old, after_id=old)
    await call(api, "member", "PUT", mine, 404, before_id=old, after_id=direct)
    await call(api, "other_member", "PUT", mine, 404, before_id=old, after_id=new)
    await call(api, "coach", "PUT", mine, 403, before_id=old, after_id=new)
    for before, after in ((new, old), (old, new)):
        await call(api, "member", "PUT", mine, before_id=before, after_id=after)
        assert await pair("coach") == [before, after]
    # One hidden clip hides the pair from everyone but its member.
    await call(api, "member", "PATCH", f"/submissions/{old}", 200, is_public=False)
    assert await pair("coach") == []
    assert await pair("member") == [old, new]
    await call(api, "member", "DELETE", mine)
    assert await pair("member") == []


async def test_members_thank_a_coach_who_reviewed_them(submission_api):  # noqa: F811
    api = submission_api
    _, sessions, users, _ = api
    path = f"/people/{users['coach'].id}/thanks"
    mine = f"{path}/{users['member'].id}"
    person = f"/people/{users['coach'].id}"

    async def listed(name="other_member"):
        return [item["content"] for item in await call(api, name, "GET", path, 200)]

    assert (await call(api, "member", "GET", person, 200))["can_thank"] is False
    await call(api, "member", "PUT", path, 403, content="Thanks")
    await reviewed_clip(api)
    assert (await call(api, "member", "GET", person, 200))["can_thank"] is True
    await call(api, "other_member", "PUT", path, 403, content="Thanks")
    await call(api, "member", "PUT", path, 422, content="   ")
    await call(api, "member", "PUT", path, 422, content="x" * 281)
    await call(api, "member", "PUT", f"/people/{users['unapproved'].id}/thanks", 404, content="Hi")
    for content in ("Thanks", "  Many thanks  "):
        await call(api, "member", "PUT", path, content=content)
    assert await listed() == ["Many thanks"]

    await call(api, "other_member", "DELETE", mine, 404)
    await call(api, "other_coach", "DELETE", mine, 404)
    for name in ("member", "coach", "admin"):
        await call(api, name, "DELETE", mine)
        assert await listed() == []
        await call(api, "member", "PUT", path, content="Again")
    async with sessions.begin() as db:
        (await db.get(User, users["member"].id)).is_active = False
    assert await listed() == []
