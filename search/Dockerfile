
FROM node:24-bookworm-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY search/vite.config.mts ./search/vite.config.mts
COPY search/ui ./search/ui
RUN npm run build:search

FROM python:3.12-slim-bookworm AS service
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/app/search \
    ZOVIK_SEARCH_DB=/data/index.sqlite3 ZOVIK_SEARCH_UI=/app/dist-search
WORKDIR /app
RUN groupadd --system zovik && useradd --system --gid zovik zovik && install -d -o zovik -g zovik /data
COPY search/requirements.txt search/requirements-serve.txt ./search/
RUN pip install --no-cache-dir -r search/requirements.txt
COPY search/zovik_search ./search/zovik_search
COPY --from=web /app/dist-search ./dist-search
USER zovik
EXPOSE 8742
CMD ["uvicorn", "zovik_search.api:app", "--host", "0.0.0.0", "--port", "8742", "--no-access-log", "--no-proxy-headers"]
