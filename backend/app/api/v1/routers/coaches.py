import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import RequireRole, get_current_user
from app.db.session import get_db
from app.models.user import User, UserRole
from app.schemas.coach import CoachProfileRead, CoachProfileUpdate, CoachRead
from app.services import coach_service

router = APIRouter(prefix="/coaches", tags=["coaches"])


@router.get("", response_model=list[CoachRead])
async def list_coaches(
    _: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> list[Row]:
    """Active, approved coaches a member can submit to."""
    return await coach_service.list_coaches(db)


@router.get("/me", response_model=CoachProfileRead)
async def read_own_profile(
    current_user: Annotated[User, Depends(RequireRole(UserRole.COACH))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> Row:
    return await coach_service.get_profile(db, current_user.id)


@router.put("/me", response_model=CoachProfileRead)
async def update_own_profile(
    payload: CoachProfileUpdate,
    current_user: Annotated[User, Depends(RequireRole(UserRole.COACH))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> Row:
    return await coach_service.update_profile(
        db, current_user, **payload.model_dump()
    )


@router.post("/{coach_id}/approve", status_code=status.HTTP_204_NO_CONTENT)
async def approve_coach(
    coach_id: uuid.UUID,
    _: Annotated[User, Depends(RequireRole(UserRole.ADMIN))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> None:
    try:
        await coach_service.approve(db, coach_id)
    except coach_service.CoachNotFound as exc:
        raise HTTPException(status_code=404, detail="Coach not found") from exc


@router.post("/{coach_id}/verify", status_code=status.HTTP_204_NO_CONTENT)
async def verify_coach(
    coach_id: uuid.UUID,
    _: Annotated[User, Depends(RequireRole(UserRole.ADMIN))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> None:
    try:
        await coach_service.set_verified(db, coach_id, True)
    except coach_service.CoachNotFound as exc:
        raise HTTPException(status_code=404, detail="Coach not found") from exc
    except coach_service.CoachNotApproved as exc:
        raise HTTPException(status_code=409, detail="Coach is not approved") from exc


@router.delete("/{coach_id}/verify", status_code=status.HTTP_204_NO_CONTENT)
async def unverify_coach(
    coach_id: uuid.UUID,
    _: Annotated[User, Depends(RequireRole(UserRole.ADMIN))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> None:
    try:
        await coach_service.set_verified(db, coach_id, False)
    except coach_service.CoachNotFound as exc:
        raise HTTPException(status_code=404, detail="Coach not found") from exc
