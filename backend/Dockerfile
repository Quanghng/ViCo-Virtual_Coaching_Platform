FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /srv

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY alembic.ini .
COPY alembic ./alembic
COPY app ./app

RUN useradd --uid 1001 --create-home api
USER 1001

# --no-proxy-headers: only TRUSTED_PROXY_IPS (app/main.py) decides whose X-Forwarded-For counts.
# The shutdown timeout closes open SSE streams, which would otherwise hold a restart until SIGKILL.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-proxy-headers", "--timeout-graceful-shutdown", "5"]
