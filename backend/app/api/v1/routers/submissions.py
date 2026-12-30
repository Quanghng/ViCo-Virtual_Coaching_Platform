import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import RequireRole, get_current_user
from app.db.session import get_db
from app.models.submission import Submission, SubmissionStatus
from app.models.user import User, UserRole
from app.schemas.submission import (
    SubmissionCreate,
    SubmissionRead,
    SubmissionVisibility,
)
from app.services import submission_service

router = APIRouter(prefix="/submissions", tags=["submissions"])


@router.post("", response_model=SubmissionRead, status_code=status.HTTP_201_CREATED)
async def create_submission(
    payload: SubmissionCreate,
    current_user: Annotated[User, Depends(RequireRole(UserRole.MEMBER))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> Submission:
    try:
        return await submission_service.create_submission(
            db,
            member=current_user,
            coach_id=payload.coach_id,
            title=payload.title,
            sport=payload.sport,
        )
    except submission_service.InvalidCoach as exc:
        raise HTTPException(
            status_code=422, detail="An active, approved coach is required"
        ) from exc


@router.get("", response_model=list[SubmissionRead])
async def list_submissions(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    status: SubmissionStatus | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[Submission]:
    return await submission_service.list_submissions(
        db, current_user, status=status, limit=limit, offset=offset
    )


@router.patch("/{submission_id}", response_model=SubmissionRead)
async def set_visibility(
    submission_id: uuid.UUID,
    payload: SubmissionVisibility,
    current_user: Annotated[User, Depends(RequireRole(UserRole.MEMBER))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> Submission:
    try:
        return await submission_service.set_visibility(
            db, current_user, submission_id, **payload.model_dump(exclude_none=True)
        )
    except submission_service.SubmissionNotFound as exc:
        raise HTTPException(status_code=404, detail="Submission not found") from exc


@router.get("/{submission_id}", response_model=SubmissionRead)
async def get_submission(
    submission_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> Submission:
    try:
        return await submission_service.get_submission(db, current_user, submission_id)
    except submission_service.SubmissionNotFound as exc:
        raise HTTPException(status_code=404, detail="Submission not found") from exc
