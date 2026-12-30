import uuid

from sqlalchemy import Row, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.coach_profile import CoachProfile
from app.models.notification import NotificationType
from app.models.user import User, UserRole
from app.services import notification_service


class CoachNotFound(Exception):
    pass


class CoachNotApproved(Exception):
    pass


# Who members may see and submit to. Needs a join on User.coach_profile.
SELECTABLE = (
    User.role == UserRole.COACH,
    User.is_active.is_(True),
    CoachProfile.is_approved.is_(True),
)

# Coaches get a profile row on their first edit or approval, hence the outer join.
_profiles = select(
    User.id,
    User.full_name,
    CoachProfile.specialization,
    CoachProfile.bio,
    func.coalesce(CoachProfile.is_approved, False).label("is_approved"),
    func.coalesce(CoachProfile.is_verified, False).label("is_verified"),
).outerjoin(User.coach_profile)


async def list_coaches(db: AsyncSession) -> list[Row]:
    # shortcut: returns every coach, page it when the list outgrows one <select>.
    result = await db.execute(
        _profiles.where(*SELECTABLE).order_by(
            CoachProfile.is_verified.desc(), User.full_name, User.id
        )
    )
    return list(result)


async def get_profile(db: AsyncSession, coach_id: uuid.UUID) -> Row:
    return (await db.execute(_profiles.where(User.id == coach_id))).one()


async def _save_profile(db: AsyncSession, coach_id: uuid.UUID, **values) -> None:
    await db.execute(
        insert(CoachProfile)
        .values(user_id=coach_id, **values)
        .on_conflict_do_update(
            index_elements=[CoachProfile.user_id],
            set_={**values, "updated_at": func.now()},
        )
    )


async def update_profile(
    db: AsyncSession,
    coach: User,
    *,
    full_name: str,
    specialization: str | None,
    bio: str | None,
) -> Row:
    coach.full_name = full_name
    await db.flush()
    await _save_profile(db, coach.id, specialization=specialization, bio=bio)
    return await get_profile(db, coach.id)


async def _require_coach(db: AsyncSession, coach_id: uuid.UUID) -> None:
    coach = await db.scalar(
        select(User.id).where(User.id == coach_id, User.role == UserRole.COACH)
    )
    if coach is None:
        raise CoachNotFound


async def approve(db: AsyncSession, coach_id: uuid.UUID) -> None:
    await _require_coach(db, coach_id)
    is_new = not (await get_profile(db, coach_id)).is_approved
    await _save_profile(db, coach_id, is_approved=True)
    if is_new:
        await notification_service.add(db, coach_id, NotificationType.COACH_APPROVED)


async def set_verified(db: AsyncSession, coach_id: uuid.UUID, verified: bool) -> None:
    """Only an approved coach can get the badge; removing it always works."""
    await _require_coach(db, coach_id)
    is_new = verified and not (await get_profile(db, coach_id)).is_verified
    updated = await db.scalar(
        update(CoachProfile)
        .where(
            CoachProfile.user_id == coach_id,
            or_(CoachProfile.is_approved.is_(True), not verified),
        )
        .values(is_verified=verified)
        .returning(CoachProfile.id)
    )
    if verified and updated is None:
        raise CoachNotApproved
    if is_new:
        await notification_service.add(db, coach_id, NotificationType.COACH_VERIFIED)
