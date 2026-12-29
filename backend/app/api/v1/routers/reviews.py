import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_realtime
from app.core.realtime import RealtimePublisher
from app.db.session import get_db
from app.models.user import User
from app.schemas.review import ReviewCreate, ReviewRead, ReviewUpdate
from app.services import message_service, review_service
from app.services.submission_service import SubmissionNotFound

router = APIRouter(prefix="/reviews", tags=["reviews"])


@router.post("", response_model=ReviewRead, status_code=status.HTTP_201_CREATED)
async def create_review(
    payload: ReviewCreate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    realtime: Annotated[RealtimePublisher, Depends(get_realtime)],
) -> object:
    try:
        review, message = await review_service.create_review(
            db,
            submission_id=payload.submission_id,
            trainer=current_user,
            feedback=payload.feedback,
            annotations=[annotation.model_dump() for annotation in payload.annotations],
        )
        await db.commit()
        await message_service.notify(realtime, message)
        return review
    except review_service.ReviewNotFound as exc:
        raise HTTPException(status_code=404, detail="Submission not found") from exc
    except review_service.ReviewConflict as exc:
        raise HTTPException(
            status_code=409, detail="Submission is not ready for review"
        ) from exc
    except review_service.ReviewNotAllowed as exc:
        raise HTTPException(status_code=403, detail="Only trainers can create reviews") from exc


@router.put("/{submission_id}", response_model=ReviewRead)
async def update_review(
    submission_id: uuid.UUID,
    payload: ReviewUpdate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    realtime: Annotated[RealtimePublisher, Depends(get_realtime)],
) -> object:
    try:
        review, message = await review_service.update_review(
            db,
            submission_id=submission_id,
            trainer=current_user,
            feedback=payload.feedback,
            annotations=[annotation.model_dump() for annotation in payload.annotations],
        )
        await db.commit()
        await message_service.notify(realtime, message)
        return review
    except review_service.ReviewNotFound as exc:
        raise HTTPException(status_code=404, detail="Review not found") from exc
    except review_service.ReviewNotAllowed as exc:
        raise HTTPException(status_code=403, detail="Only trainers can edit reviews") from exc


@router.get("/{submission_id}", response_model=ReviewRead)
async def get_review(
    submission_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> object:
    try:
        return await review_service.get_review(db, current_user, submission_id)
    except (review_service.ReviewNotFound, SubmissionNotFound) as exc:
        raise HTTPException(status_code=404, detail="Review not found") from exc
