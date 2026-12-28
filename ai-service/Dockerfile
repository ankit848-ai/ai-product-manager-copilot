# The FastAPI service and the Streamlit reports
FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /bin/uv
WORKDIR /app/ai-service
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev
COPY . .
RUN useradd -m prism && mkdir -p /app/.data/chroma && chown -R prism /app/.data
USER prism
ENV PATH="/app/ai-service/.venv/bin:$PATH"
# Downloads the local embedding model into the image, so the container starts ready
RUN python -m app.vectors
EXPOSE 8001 8501
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"]
