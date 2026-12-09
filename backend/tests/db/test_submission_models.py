from sqlalchemy.orm import configure_mappers

from app.models import Base, Review, ReviewAnnotation, Submission, SubmissionStatus


def test_submission_mapping_and_lifecycle():
    configure_mappers()

    assert {status.value for status in SubmissionStatus} == {
        "DRAFT",
        "PENDING",
        "UPLOADED",
        "TRANSCODING",
        "READY",
        "REVIEWED",
        "FAILED",
    }
    assert Submission.media_asset.property.uselist is False
    assert {"submissions", "conversations", "media_assets"} <= set(Base.metadata.tables)
    assert Base.metadata.tables["media_assets"].c.submission_id.unique
    assert Base.metadata.tables["media_assets"].c.submission_id.nullable
    assert not Submission.__table__.c.conversation_id.nullable
    assert Submission.review.property.uselist is False
    assert Review.annotations.property.uselist is True
    assert Review.__table__.c.submission_id.unique
    assert ReviewAnnotation.__table__.c.timestamp_seconds is not None
