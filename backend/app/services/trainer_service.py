import uuid

from sqlalchemy import Row, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.trainer_profile import TrainerProfile
from app.models.user import User, UserRole


class TrainerNotFound(Exception):
    pass


# Who clients may see and submit to. Needs a join on User.trainer_profile.
SELECTABLE = (
    User.role == UserRole.TRAINER,
    User.is_active.is_(True),
    TrainerProfile.is_approved.is_(True),
)

# Trainers get a profile row on their first edit or approval, hence the outer join.
_profiles = select(
    User.id,
    User.full_name,
    TrainerProfile.specialization,
    TrainerProfile.bio,
    func.coalesce(TrainerProfile.is_approved, False).label("is_approved"),
).outerjoin(User.trainer_profile)


async def list_trainers(db: AsyncSession) -> list[Row]:
    # shortcut: returns every trainer, page it when the list outgrows one <select>.
    result = await db.execute(
        _profiles.where(*SELECTABLE).order_by(User.full_name, User.id)
    )
    return list(result)


async def get_profile(db: AsyncSession, trainer_id: uuid.UUID) -> Row:
    return (await db.execute(_profiles.where(User.id == trainer_id))).one()


async def _save_profile(db: AsyncSession, trainer_id: uuid.UUID, **values) -> None:
    await db.execute(
        insert(TrainerProfile)
        .values(user_id=trainer_id, **values)
        .on_conflict_do_update(
            index_elements=[TrainerProfile.user_id],
            set_={**values, "updated_at": func.now()},
        )
    )


async def update_profile(
    db: AsyncSession,
    trainer: User,
    *,
    full_name: str,
    specialization: str | None,
    bio: str | None,
) -> Row:
    trainer.full_name = full_name
    await db.flush()
    await _save_profile(db, trainer.id, specialization=specialization, bio=bio)
    return await get_profile(db, trainer.id)


async def approve(db: AsyncSession, trainer_id: uuid.UUID) -> None:
    trainer = await db.scalar(
        select(User.id).where(User.id == trainer_id, User.role == UserRole.TRAINER)
    )
    if trainer is None:
        raise TrainerNotFound
    await _save_profile(db, trainer_id, is_approved=True)
