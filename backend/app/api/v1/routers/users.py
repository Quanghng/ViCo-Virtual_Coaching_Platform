from fastapi import APIRouter, Depends

from app.api.deps import RequireRole, get_current_user
from app.models.user import User, UserRole
from app.schemas.auth import UserRead

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/me", response_model=UserRead)
async def read_current_user(
    current_user: User = Depends(get_current_user),
) -> User:
    """Return the currently authenticated user."""
    return current_user


@router.get("/trainer-area", response_model=UserRead)
async def trainer_only(
    current_user: User = Depends(RequireRole(UserRole.TRAINER, UserRole.ADMIN)),
) -> User:
    """Example endpoint restricted to TRAINER (or ADMIN) roles."""
    return current_user
