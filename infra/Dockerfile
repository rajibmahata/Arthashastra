# api and worker share this image (docs/02-ARCHITECTURE.md)
FROM python:3.12-slim AS base
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /usr/local/bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY arthashastra ./arthashastra
RUN uv sync --frozen --no-dev
RUN useradd --system --uid 10001 --no-create-home app
USER app
ENV PATH="/app/.venv/bin:$PATH"
EXPOSE 8000
CMD ["uvicorn", "arthashastra.api.app:app_factory", "--factory", "--host", "0.0.0.0", "--port", "8000", "--workers", "2"]
