# syntax=docker/dockerfile:1

FROM python:3.12-slim-bookworm AS builder
RUN pip install --no-cache-dir uv==0.11.32
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never
WORKDIR /app
# Dependencies first so source edits do not invalidate this layer.
COPY pyproject.toml uv.lock README.md ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev --extra anthropic --no-install-project
COPY src ./src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev --extra anthropic --no-editable

FROM python:3.12-slim-bookworm
# git is needed to index repositories given as URLs.
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 stratum \
    && mkdir /data && chown stratum:stratum /data
COPY --from=builder --chown=stratum:stratum /app/.venv /app/.venv
COPY --chown=stratum:stratum web /app/web
ENV PATH=/app/.venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    STRATUM_DATA_DIR=/data \
    STRATUM_WEB_DIR=/app/web \
    STRATUM_JSON_LOGS=true
USER stratum
WORKDIR /app
VOLUME ["/data"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4)"]
CMD ["uvicorn", "stratum.api.app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]
