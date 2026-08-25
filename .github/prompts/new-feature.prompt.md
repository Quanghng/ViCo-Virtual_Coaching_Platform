---
name: new-media-feature
description: "End-to-end media feature generator from schema to UI."
argument-hint: "Describe the feature to implement"
---

Plan and implement the feature: ${input:featureDescription}

First, review [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md) and [README.md](../../README.md) to ground the feature in the existing models, media/upload lifecycle, RabbitMQ topology, and the Cardinal Rule. Each delegated agent below must keep its work consistent with those docs.

1. Run `@architect` to define the SQLAlchemy schema, S3 bucket policy updates, and the RabbitMQ routing payload.
2. Run `@backend` to generate the FastAPI endpoints to request presigned URLs and handle the completion webhooks.
3. Run `@worker` to write the specific `ffmpeg` transcode job for this feature.
4. Run `@frontend` to build the Next.js pages and the direct S3 upload components.