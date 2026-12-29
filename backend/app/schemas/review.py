import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints


class ReviewAnnotationCreate(BaseModel):
    timestamp_seconds: float = Field(ge=0)
    content: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)
    ]


class ReviewUpdate(BaseModel):
    feedback: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20000)
    ]
    # No default: on update, a missing list would silently delete every annotation.
    annotations: list[ReviewAnnotationCreate] = Field(max_length=200)


class ReviewCreate(ReviewUpdate):
    submission_id: uuid.UUID
    annotations: list[ReviewAnnotationCreate] = Field(default_factory=list, max_length=200)


class ReviewAnnotationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    timestamp_seconds: float
    content: str
    created_at: datetime


class ReviewRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    submission_id: uuid.UUID
    trainer_id: uuid.UUID
    feedback: str
    annotations: list[ReviewAnnotationRead]
    created_at: datetime
    updated_at: datetime
