import uuid
from datetime import datetime
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

# A fraction of the video frame's width or height, so a drawing fits any player size.
Coordinate = Annotated[float, Field(ge=0, le=1)]
POINTS_PER_TOOL = {"line": 2, "arrow": 2, "angle": 3, "circle": 2, "rectangle": 2, "text": 1}
MAX_POINTS_PER_REVIEW = 20_000


class AnnotationShape(BaseModel):
    """`angle`: side, corner, side. `circle`: centre, edge. `rectangle`: opposite corners."""

    tool: Literal["line", "arrow", "angle", "circle", "rectangle", "freehand", "text"]
    points: list[tuple[Coordinate, Coordinate]] = Field(min_length=1)
    text: (
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)] | None
    ) = None

    @model_validator(mode="after")
    def check_tool(self) -> Self:
        if len(self.points) != POINTS_PER_TOOL.get(self.tool, len(self.points)):
            raise ValueError("Wrong number of points for this tool")
        if (self.tool == "text") != (self.text is not None):
            raise ValueError("Only the text tool takes a text, and it needs one")
        return self


class ReviewAnnotationCreate(BaseModel):
    timestamp_seconds: float = Field(ge=0)
    content: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)
    ]
    shapes: list[AnnotationShape] = Field(default_factory=list)


class ReviewUpdate(BaseModel):
    feedback: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20000)
    ]
    # No default: on update, a missing list would silently delete every annotation.
    annotations: list[ReviewAnnotationCreate] = Field(max_length=200)

    @model_validator(mode="after")
    def limit_drawing_size(self) -> Self:
        points = sum(len(shape.points) for note in self.annotations for shape in note.shapes)
        if points > MAX_POINTS_PER_REVIEW:
            raise ValueError("The drawings are too large")
        return self


class ReviewCreate(ReviewUpdate):
    submission_id: uuid.UUID
    annotations: list[ReviewAnnotationCreate] = Field(default_factory=list, max_length=200)


class ReviewAnnotationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    timestamp_seconds: float
    content: str
    shapes: list[AnnotationShape]
    created_at: datetime


class ReviewRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    submission_id: uuid.UUID
    coach_id: uuid.UUID
    feedback: str
    annotations: list[ReviewAnnotationRead]
    created_at: datetime
    updated_at: datetime
