import uuid

import pytest

from app.models import CoachProfile, MemberProfile, User
from tests.integration.test_feed import post_clip
from tests.integration.test_submissions import (  # noqa: F401 - fixtures
    anyio_backend,
    authorization,
    database_url,
    submission_api,
)

pytestmark = pytest.mark.anyio


async def read(client, viewer, person_id):
    return await client.get(f"/api/v1/people/{person_id}", headers=authorization(viewer))


async def clips(client, viewer, person, **params):
    response = await client.get(
        "/api/v1/feed",
        headers=authorization(viewer),
        params={"person_id": str(person.id), **params},
    )
    assert response.status_code == 200, response.text
    return {item["submission_id"]: item["is_public"] for item in response.json()}


async def review(client, coach, submission_id):
    response = await client.post(
        "/api/v1/reviews",
        headers=authorization(coach),
        json={"submission_id": submission_id, "feedback": "Good", "annotations": []},
    )
    assert response.status_code == 201, response.text


async def test_who_has_a_profile_and_what_it_shows(submission_api):  # noqa: F811
    client, sessions, users, _ = submission_api
    async with sessions.begin() as db:
        db.add(MemberProfile(user_id=users["member"].id, goals="Land softly", fitness_level="Beginner"))
        db.add(CoachProfile(user_id=users["unapproved"].id, bio="Not checked yet"))
        (await db.get(User, users["other_member"].id)).is_active = False

    member = await read(client, users["coach"], users["member"].id)
    assert member.status_code == 200
    body = member.json()
    assert (body["full_name"], body["role"]) == ("Name of member", "MEMBER")
    assert (body["level"], body["goals"]) == ("Beginner", "Land softly")
    assert body["numbers"] is None
    assert "example.com" not in member.text  # No email address.

    coach = (await read(client, users["member"], users["coach"].id)).json()
    assert (coach["role"], coach["is_approved"], coach["numbers"]) == ("COACH", True, None)

    for name in ("admin", "inactive", "other_member", "unapproved"):
        assert (await read(client, users["member"], users[name].id)).status_code == 404, name
    assert (await read(client, users["member"], uuid.uuid4())).status_code == 404
    own = await read(client, users["unapproved"], users["unapproved"].id)
    assert (own.status_code, own.json()["is_approved"]) == (200, False)


async def test_clips_and_numbers_leave_private_clips_out(submission_api):  # noqa: F811
    client, _, users, _ = submission_api
    member, coach, stranger = users["member"], users["coach"], users["other_member"]
    public, _ = await post_clip(submission_api)
    hidden, _ = await post_clip(submission_api)
    direct, _ = await post_clip(submission_api, "coach")
    waiting, _ = await post_clip(submission_api)
    for submission_id in (public, hidden):
        claim = await client.post(
            f"/api/v1/feed/{submission_id}/claim", headers=authorization(coach)
        )
        assert claim.status_code == 200
    # Picked but not reviewed yet: not on the coach's profile.
    assert await clips(client, stranger, coach) == {}
    for submission_id in (public, hidden, direct):
        await review(client, coach, submission_id)
    private = await client.patch(
        f"/api/v1/submissions/{hidden}", headers=authorization(member), json={"is_public": False}
    )
    assert private.status_code == 200

    assert await clips(client, stranger, member) == {public: True, waiting: True}
    assert await clips(client, stranger, member, waiting=True) == {waiting: True}
    assert await clips(client, member, member) == {public: True, hidden: False, waiting: True}
    for viewer in (stranger, member, coach):
        assert await clips(client, viewer, coach) == {public: True}
    # The member's own private clips stay out of the feed itself.
    feed = await client.get("/api/v1/feed", headers=authorization(member))
    assert {item["submission_id"] for item in feed.json()} == {public, waiting}

    numbers = (await read(client, stranger, member.id)).json()["numbers"]
    assert numbers == {"reviews": 1, "people_helped": None, "clips_posted": 2}
    numbers = (await read(client, stranger, coach.id)).json()["numbers"]
    assert numbers == {"reviews": 3, "people_helped": 1, "clips_posted": None}
