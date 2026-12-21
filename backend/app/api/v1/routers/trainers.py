import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import RequireRole, get_current_user
from app.db.session import get_db
from app.models.user import User, UserRole
from app.schemas.trainer import TrainerProfileRead, TrainerProfileUpdate, TrainerRead
from app.services import trainer_service

router = APIRouter(prefix="/trainers", tags=["trainers"])


@router.get("", response_model=list[TrainerRead])
async def list_trainers(
    _: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> list[Row]:
    """Active, approved trainers a client can submit to."""
    return await trainer_service.list_trainers(db)


@router.get("/me", response_model=TrainerProfileRead)
async def read_own_profile(
    current_user: Annotated[User, Depends(RequireRole(UserRole.TRAINER))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> Row:
    return await trainer_service.get_profile(db, current_user.id)


@router.put("/me", response_model=TrainerProfileRead)
async def update_own_profile(
    payload: TrainerProfileUpdate,
    current_user: Annotated[User, Depends(RequireRole(UserRole.TRAINER))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> Row:
    return await trainer_service.update_profile(
        db, current_user, **payload.model_dump()
    )


@router.post("/{trainer_id}/approve", status_code=status.HTTP_204_NO_CONTENT)
async def approve_trainer(
    trainer_id: uuid.UUID,
    _: Annotated[User, Depends(RequireRole(UserRole.ADMIN))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> None:
    try:
        await trainer_service.approve(db, trainer_id)
    except trainer_service.TrainerNotFound as exc:
        raise HTTPException(status_code=404, detail="Trainer not found") from exc
