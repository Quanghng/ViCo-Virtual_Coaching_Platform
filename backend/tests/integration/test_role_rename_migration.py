"""The CLIENT/TRAINER -> MEMBER/COACH migration keeps every row, both ways."""

import uuid

import pytest
from sqlalchemy import text

from app.core.security import create_access_token
from app.models import (
    Base,
    Conversation,
    Message,
    MessageType,
    Submission,
    SubmissionStatus,
)
from tests.integration.test_submissions import (  # noqa: F401
    anyio_backend,
    authorization,
    create_draft,
    database_url,
    run_alembic,
    submission_api,
)

pytestmark = pytest.mark.anyio

OLD_REVISION = "d2f6a1c9e3b7"
NEW_REVISION = "f3b8c1d5a7e2"
OLD_NAMES = {"member_profiles": "client_profiles", "coach_profiles": "trainer_profiles"}
OLD_MESSAGE = "The trainer updated the review."

# Every table, column, index, constraint and enum value that names a role.
ROLE_NAMES = """
    SELECT name FROM (
        SELECT relname::text AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace
        UNION SELECT a.attname::text FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
            WHERE c.relnamespace = 'public'::regnamespace AND NOT a.attisdropped
            AND c.relkind = 'r'  -- indexes keep a private, stale copy of column labels
        UNION SELECT conname::text FROM pg_constraint
            WHERE connamespace = 'public'::regnamespace
        UNION SELECT enumlabel::text FROM pg_enum
    ) AS names WHERE name ~* :pattern
"""


# Tables that do not exist yet at this migration.
ADDED_LATER = {
    "notifications",
    "comments",
    "clip_votes",
    "comment_votes",
    "follows",
    "progress_pins",
    "thanks",
}


async def test_role_rename_keeps_existing_data(submission_api, database_url):  # noqa: F811
    client, sessions, users, _ = submission_api
    coach, member = authorization(users["coach"]), authorization(users["member"])
    draft = await create_draft(client, users)
    async with sessions.begin() as db:
        submission = await db.get(Submission, uuid.UUID(draft["id"]))
        submission.status = SubmissionStatus.READY
    review = {"feedback": "Good", "annotations": [{"timestamp_seconds": 1.5, "content": "Here"}]}
    response = await client.post(
        "/api/v1/reviews", headers=coach, json={"submission_id": draft["id"], **review}
    )
    assert response.status_code == 201
    path = f"/api/v1/reviews/{draft['id']}"
    assert (await client.put(path, headers=coach, json=review)).status_code == 200
    async with sessions.begin() as db:
        conversation = await db.get(Conversation, uuid.UUID(draft["conversation_id"]))
        # A person typed the same words: neither direction may touch them.
        for content in (OLD_MESSAGE, "The review was updated."):
            db.add(
                Message(
                    conversation=conversation,
                    sender_id=users["member"].id,
                    type=MessageType.TEXT,
                    content=content,
                )
            )

    async def migrate(direction, revision):
        run_alembic(database_url.database, direction, revision)
        await sessions.kw["bind"].dispose()  # drop connections that cached the old schema

    async def rows(names):
        async with sessions() as db:
            return {
                table.name: [
                    tuple(row)
                    for row in await db.execute(
                        text(f"SELECT * FROM {names.get(table.name, table.name)} ORDER BY id")
                    )
                ]
                for table in Base.metadata.sorted_tables
                if table.name not in ADDED_LATER
            }

    async def scalars(statement, **params):
        async with sessions() as db:
            return list(await db.scalars(text(statement), params))

    # Later migrations add columns, so compare rows at this migration, not at head.
    await migrate("downgrade", NEW_REVISION)
    before = await rows({})
    for table in ("users", "coach_profiles", "submissions", "reviews", "review_annotations"):
        assert before[table], table
    constraints = "SELECT count(*) FROM pg_constraint WHERE connamespace = 'public'::regnamespace"
    constraint_count = await scalars(constraints)

    await migrate("downgrade", OLD_REVISION)
    try:
        old = await rows(OLD_NAMES)
        # Only the role values and the system message differ, everything else is untouched.
        assert {t: r for t, r in old.items() if t not in ("users", "messages")} == {
            t: r for t, r in before.items() if t not in ("users", "messages")
        }
        old_roles = {"MEMBER": "CLIENT", "COACH": "TRAINER", "ADMIN": "ADMIN"}
        assert old["users"] == [
            tuple(old_roles.get(value, value) if isinstance(value, str) else value for value in row)
            for row in before["users"]
        ]
        system = "SELECT content FROM messages WHERE type = 'SYSTEM'"
        typed = "SELECT content FROM messages WHERE type = 'TEXT' ORDER BY content"
        assert await scalars(system) == [OLD_MESSAGE]
        assert await scalars(typed) == ["The review was updated.", OLD_MESSAGE]
        assert await scalars(ROLE_NAMES, pattern="member|coach") == []
    finally:
        await migrate("upgrade", NEW_REVISION)
        after = await rows({})
        after_constraint_count = await scalars(constraints)
        await migrate("upgrade", "head")

    assert after == before
    assert await scalars(system) == ["The review was updated."]
    assert await scalars(ROLE_NAMES, pattern="client|trainer") == []
    assert after_constraint_count == constraint_count

    # A token issued before the rename still works: the role comes from the database.
    token = create_access_token(subject=str(users["member"].id), role="CLIENT")
    response = await client.get(path, headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert response.json() == (await client.get(path, headers=member)).json()
    assert response.json()["coach_id"] == str(users["coach"].id)
