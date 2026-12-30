import uuid

from sqlalchemy import Row, distinct, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.coach_profile import CoachProfile
from app.models.member_profile import MemberProfile
from app.models.review import Review
from app.models.social import Follow
from app.models.submission import Submission
from app.models.user import User, UserRole
from app.schemas.person import PersonNumbers
from app.services.feed_service import IN_FEED

HAS_PROFILE = or_(User.role == UserRole.MEMBER, CoachProfile.is_approved.is_(True))


class PersonNotFound(Exception):
    pass


async def has_public_profile(db: AsyncSession, user_id: uuid.UUID) -> bool:
    found = await db.scalar(
        select(User.id).outerjoin(User.coach_profile).where(User.id == user_id, HAS_PROFILE)
    )
    return found is not None


async def get_person(db: AsyncSession, viewer: User, person_id: uuid.UUID) -> Row:
    """Admins have no profile, and a coach waiting for approval is the only one to see theirs."""
    person = (
        await db.execute(
            select(
                User.id,
                User.full_name,
                User.role,
                User.created_at.label("joined_at"),
                MemberProfile.fitness_level.label("level"),
                MemberProfile.goals,
                CoachProfile.specialization,
                CoachProfile.bio,
                func.coalesce(CoachProfile.is_approved, False).label("is_approved"),
                func.coalesce(CoachProfile.is_verified, False).label("is_verified"),
                User.avatar_key,
                exists()
                .where(Follow.follower_id == viewer.id, Follow.followed_id == User.id)
                .label("is_following"),
                exists()
                .where(
                    Review.coach_id == User.id,
                    Review.submission_id == Submission.id,
                    Submission.member_id == viewer.id,
                )
                .label("can_thank"),
            )
            .outerjoin(User.member_profile)
            .outerjoin(User.coach_profile)
            .where(
                User.id == person_id,
                User.is_active.is_(True),
                User.role != UserRole.ADMIN,
                or_(HAS_PROFILE, User.id == viewer.id),
            )
        )
    ).one_or_none()
    if person is None:
        raise PersonNotFound
    return person


async def get_numbers(db: AsyncSession, person: Row) -> PersonNumbers | None:
    """None until the first review."""
    if person.role == UserRole.COACH:
        reviews, people = (
            await db.execute(
                select(func.count(), func.count(distinct(Submission.member_id)))
                .select_from(Review)
                .join(Review.submission)
                .where(Review.coach_id == person.id)
            )
        ).one()
        return PersonNumbers(reviews=reviews, people_helped=people) if reviews else None
    # Only what the feed shows, so the numbers never hint at a member's private clips.
    clips, reviews = (
        await db.execute(
            select(func.count(), func.count(Review.id))
            .select_from(Submission)
            .outerjoin(Submission.review)
            .where(Submission.member_id == person.id, *IN_FEED)
        )
    ).one()
    return PersonNumbers(reviews=reviews, clips_posted=clips) if reviews else None
