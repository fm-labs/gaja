# Gaja server: the DMS API (/api/v1) and the web UI in one image.
#
#   docker build -t gaja .
#   docker run --rm -p 127.0.0.1:8088:8088 -v gaja-data:/data -v ~/Documents:/documents:ro gaja
#
# Index files from inside the container, so the stored absolute paths (/documents/…) match what the server sees:
#
#   docker run --rm -v gaja-data:/data -v ~/Documents:/documents:ro -e TIKA_URL=http://host.docker.internal:9998 \
#       gaja gaja-ingest /documents
#
# The server has no authentication: publish the port on 127.0.0.1 only.

# ------------------------------------------------------------------ web UI
FROM node:26-slim AS ui
WORKDIR /ui
RUN npm install -g pnpm@12
COPY ui/package.json ui/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY ui/ ./
RUN pnpm build

# ------------------------------------------------------------------ server
FROM python:3.14-slim

# poppler (pdf2image) and tesseract: OCR of scanned PDFs during ingest; curl: the health check
RUN apt-get update \
    && apt-get install -y --no-install-recommends poppler-utils tesseract-ocr curl \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

WORKDIR /app
COPY pyproject.toml ./
COPY src/ src/
RUN uv pip install --system --no-cache .

COPY --from=ui /ui/dist /app/ui/dist

RUN useradd --create-home --uid 1000 gaja && mkdir /data && chown gaja:gaja /data
USER gaja

ENV HOST=0.0.0.0 \
    PORT=8088 \
    GAJA_UI_DIR=/app/ui/dist \
    GAJA_DMS_DB=/data/gaja.db \
    GAJA_DMS_CACHE=/data/cache \
    GAJA_DMS_VIEWS=/data/views.json \
    GAJA_DMS_RULES=/data/tag-rules.json \
    GAJA_DMS_LLM_LOG=/data/llm-log.jsonl \
    GAJA_INGEST_DIRS=/documents \
    PYTHONUNBUFFERED=1

VOLUME /data
EXPOSE 8088

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
    CMD curl -fsS -o /dev/null "http://127.0.0.1:${PORT}/openapi.json" || exit 1

CMD ["gaja-server"]
