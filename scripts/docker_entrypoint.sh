#!/usr/bin/env bash
set -euo pipefail

# Ensure app/core/config.py resolve_env_files() finds an env file when running purely from Docker env vars.
ENV_NAME="${ENV:-production}"
if [ -z "${ENV_FILE:-}" ] && [ ! -f "/app/.env" ] && [ ! -f "/app/.env.${ENV_NAME}" ]; then
  touch "/app/.env.${ENV_NAME}"
fi

# Ensure upload/artifact storage directories exist.
mkdir -p /app/storage/uploads /app/storage/artifacts /app/logs

if [ "${AUTO_MIGRATE:-true}" = "true" ]; then
  echo "[y-point] Running Alembic database migrations..."
  alembic upgrade head
fi

echo "[y-point] Starting Uvicorn on 0.0.0.0:${RUN_PORT:-8000} (workers=${UVICORN_WORKERS:-2})..."
exec uvicorn app.main:app \
  --host 0.0.0.0 \
  --port "${RUN_PORT:-8000}" \
  --workers "${UVICORN_WORKERS:-2}" \
  --proxy-headers
