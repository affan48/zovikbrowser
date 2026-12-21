
import hmac
import os
import time
from collections import OrderedDict
from threading import Lock
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .config import DATABASE, FRONTEND
from .index import SQLiteIndex, connection, initialize
from .jobs import MAX_SUBMISSION, change_control, dashboard, enqueue, retry, seed_delete, seed_put, submit


class SearchQuery(BaseModel):
    q: Annotated[str, Field(max_length=512)] = ""
    page: Annotated[int, Field(ge=1, le=1000)] = 1
    size: Annotated[int, Field(ge=1, le=30)] = 10
    literal: bool = False


class SeedConfig(BaseModel):
    url: Annotated[str, Field(min_length=1, max_length=2048)]
    enabled: bool = True
    interval_hours: Annotated[int, Field(ge=24, le=8760)] = 168


class URLSubmission(BaseModel):
    urls: Annotated[list[Annotated[str, Field(min_length=1, max_length=2048)]], Field(min_length=1, max_length=MAX_SUBMISSION)]
    kind: Literal["page", "sitemap"] = "page"
    discover: bool = False
    rights_confirmed: Literal[True]


def create_app(path=DATABASE, frontend=FRONTEND, token=None, allowed_hosts=None):
    @asynccontextmanager
    async def lifespan(_):
        initialize(path)
        yield

    index = SQLiteIndex(path)
    admin_token = token if token is not None else os.environ.get("ZOVIK_ADMIN_TOKEN", "")
    service = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    hosts = allowed_hosts or os.environ.get("ZOVIK_SEARCH_ALLOWED_HOSTS", "127.0.0.1,localhost").split(",")
    service.add_middleware(TrustedHostMiddleware, allowed_hosts=[host.strip() for host in hosts])

    @service.middleware("http")
    async def headers(request, call_next):
        response = await call_next(request)
        response.headers["Content-Security-Policy"] = (
            "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
            "base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
        )
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Robots-Tag"] = "noindex, nofollow"
        return response

    def authorize(authorization: Annotated[str | None, Header()] = None):
        if len(admin_token) < 24:
            raise HTTPException(503, "Administration is disabled until a token is configured.")
        if not authorization or not hmac.compare_digest(
            authorization.encode("utf-8"), f"Bearer {admin_token}".encode("utf-8")
        ):
            raise HTTPException(401, "Administrator token required.", headers={"WWW-Authenticate": "Bearer"})

    privileged = [Depends(authorize)]

    cache = OrderedDict()
    lock = Lock()

    @service.get("/api/health")
    def health():
        with connection(path) as db:
            documents = db.execute("SELECT count(*) FROM documents").fetchone()[0]
            job = db.execute("SELECT status FROM jobs ORDER BY id DESC LIMIT 1").fetchone()
        sizes = (path, path.with_name(path.name + "-wal"), path.with_name(path.name + "-shm"))
        def size(file):
            try:
                return file.stat().st_size
            except FileNotFoundError:
                return 0
        return {"service": "zovik-search", "documents": documents, "frontendReady": (frontend / "index.html").is_file(),
                "storageBytes": sum(size(file) for file in sizes), "crawler": job[0] if job else "idle"}

    @service.post("/api/suggest")
    def suggest(payload: SearchQuery):
        return {"suggestions": index.suggest(payload.q)}

    @service.get("/api/search")
    def query(q: Annotated[str, Query(max_length=512)] = "",
              page: Annotated[int, Query(ge=1, le=1000)] = 1,
              size: Annotated[int, Query(ge=1, le=30)] = 10):
        return index.search(q, page, size)

    @service.post("/api/search")
    def search_body(payload: SearchQuery, x_zovik_normal_cache: Annotated[str | None, Header()] = None):
        if x_zovik_normal_cache != "1":
            return index.search(payload.q, payload.page, payload.size, fallback=not payload.literal)
        key = payload.q, payload.page, payload.size, not payload.literal
        with lock:
            now = time.monotonic()
            for expired in [item for item, (expiry, _) in cache.items() if expiry <= now]:
                del cache[expired]
            if key in cache:
                cache.move_to_end(key)
                return cache[key][1]
        result = index.search(*key)
        with lock:
            cache[key] = time.monotonic() + 8, result
            cache.move_to_end(key)
            if len(cache) > 64:
                cache.popitem(last=False)
        return result

    @service.get("/api/admin/status", dependencies=privileged)
    def status():
        return dashboard(path)

    @service.put("/api/admin/seeds", status_code=204, dependencies=privileged)
    def save_seed(payload: SeedConfig):
        try:
            seed_put(path, payload.url, payload.enabled, payload.interval_hours)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        return Response(status_code=204)

    @service.delete("/api/admin/seeds", status_code=204, dependencies=privileged)
    def delete_seed(url: Annotated[str, Query(max_length=2048)]):
        try:
            seed_delete(path, url)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        return Response(status_code=204)

    @service.post("/api/admin/crawls", status_code=202, dependencies=privileged)
    def start_crawl():
        try:
            job = enqueue(path)
        except ValueError as error:
            raise HTTPException(409, str(error)) from error
        return {"job": job}

    @service.post("/api/admin/submissions", status_code=202, dependencies=privileged)
    def submit_urls(payload: URLSubmission):
        try:
            return {"job": submit(path, payload.urls, sitemap=payload.kind == "sitemap", discover=payload.discover)}
        except ValueError as error:
            raise HTTPException(422, str(error)) from error

    @service.post("/api/admin/retries/{job}", status_code=202, dependencies=privileged)
    def retry_urls(job: int):
        try:
            return {"job": retry(path, job)}
        except ValueError as error:
            raise HTTPException(409, str(error)) from error

    @service.post("/api/admin/crawls/{job}/{action}", status_code=204, dependencies=privileged)
    def crawl_action(job: int, action: Literal["pause", "run", "cancel"]):
        try:
            change_control(path, job, action)
        except ValueError as error:
            raise HTTPException(409, str(error)) from error
        return Response(status_code=204)

    if (frontend / "assets").is_dir():
        service.mount("/assets", StaticFiles(directory=frontend / "assets"), name="assets")

    @service.get("/", include_in_schema=False)
    @service.get("/search", include_in_schema=False)
    @service.get("/admin", include_in_schema=False)
    def ui():
        if not (frontend / "index.html").is_file():
            raise HTTPException(503, "Build the search frontend using npm run build:search.")
        return FileResponse(frontend / "index.html")

    return service


app = create_app()
