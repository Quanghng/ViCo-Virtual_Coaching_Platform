import pytest
from pydantic import ValidationError

from app.schemas.review import MAX_POINTS_PER_REVIEW, ReviewUpdate


def review(*shapes):
    note = {"timestamp_seconds": 1, "content": "Here", "shapes": shapes}
    return ReviewUpdate.model_validate({"feedback": "Good", "annotations": [note]})


def test_accepts_every_tool():
    a, b, c = (0, 0), (0.5, 0.5), (1, 1)
    review(
        *({"tool": tool, "points": [a, b]} for tool in ("line", "arrow", "circle", "rectangle")),
        {"tool": "angle", "points": [a, b, c]},
        {"tool": "freehand", "points": [a, b, c, a]},
        {"tool": "text", "points": [a], "text": "Hip"},
    )


@pytest.mark.parametrize(
    "shape",
    [
        {"tool": "star", "points": [(0, 0), (1, 1)]},
        {"tool": "line", "points": [(0, 0)]},
        {"tool": "angle", "points": [(0, 0), (1, 1)]},
        {"tool": "freehand", "points": []},
        {"tool": "line", "points": [(0, 0), (1.1, 1)]},
        {"tool": "line", "points": [(0, 0), (float("nan"), 1)]},
        {"tool": "line", "points": [(0, 0), (1, 1)], "text": "Hip"},
        {"tool": "text", "points": [(0, 0)]},
        {"tool": "text", "points": [(0, 0)], "text": " "},
        {"tool": "text", "points": [(0, 0)], "text": "x" * 41},
        {"tool": "freehand", "points": [(0, 0)] * (MAX_POINTS_PER_REVIEW + 1)},
    ],
)
def test_rejects_malformed_shapes(shape):
    with pytest.raises(ValidationError):
        review(shape)
