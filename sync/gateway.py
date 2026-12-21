"""Optional sync gateway. Start separately from the browser."""
import json
import os
import re
from datetime import datetime, timezone
from typing import Literal
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID

from fastapi import FastAPI, Header, HTTPException, Request as Incoming, Response
from starlette.concurrency import run_in_threadpool

Collection = Literal["history", "searches", "bookmarks", "preferences", "theme", "tabs", "extension_settings"]
MAX_BODY = 131072
FIELDS = {
    "history": {"url", "title", "visited"},
    "searches": {"query", "visited"},
    "bookmarks": {"url", "title", "folder"},
    "preferences": {"engine", "sidebar", "inactiveMinutes", "profile"},
    "theme": {"theme"},
    "tabs": {"url", "pinned"},
    "extension_settings": {"key", "enabled"},
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


def supabase(method, resource, authorization, query=None, payload=None, prefer=None):
    base = os.environ.get("ZOVIK_SYNC_SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("ZOVIK_SYNC_SUPABASE_KEY", "")
    if not re.fullmatch(r"https://[a-z0-9]+\.supabase\.co", base) or not re.fullmatch(r"sb_publishable_[a-zA-Z0-9_-]+", key):
        raise HTTPException(503, "Sync is not configured.")
    if not authorization or not re.fullmatch(r"Bearer [A-Za-z0-9._-]{1,8192}", authorization):
        raise HTTPException(401, "A Supabase user access token is required.")
    headers = {"Authorization": authorization, "apikey": key, "Content-Type": "application/json"}
    if prefer:
        headers["Prefer"] = prefer
    endpoint = f"{base}/rest/v1/{resource}"
    if query:
        endpoint += "?" + urlencode(query)
    request = Request(endpoint, data=json.dumps(payload).encode() if payload is not None else None,
                      headers=headers, method=method)
    try:
        with build_opener(NoRedirect).open(request, timeout=5) as reply:
            data = reply.read(MAX_BODY * 2)
            return json.loads(data) if data else None
    except HTTPError as error:
        with error:
            if error.code in (401, 403):
                raise HTTPException(error.code, "Authorization or sync consent is required.") from None
            if error.code == 409:
                raise HTTPException(409, "Sync record conflicts with existing data.") from None
            raise HTTPException(502, "Sync storage rejected the request.") from None
    except (URLError, OSError, ValueError):
        raise HTTPException(502, "Sync storage is unavailable.") from None


async def bounded_json(request):
    payload = bytearray()
    async for chunk in request.stream():
        if len(payload) + len(chunk) > MAX_BODY:
            raise HTTPException(413, "Sync request exceeded the size limit.")
        payload.extend(chunk)
    try:
        return json.loads(payload)
    except (ValueError, RecursionError):
        raise HTTPException(400, "Invalid sync payload.") from None


def validate_payload(collection, payload):
    records = [payload] if collection in {"preferences", "theme"} else payload
    if not isinstance(records, list) or len(records) > 500:
        raise HTTPException(422, "Invalid collection format.")
    for row in records:
        if not isinstance(row, dict) or not row or not row.keys() <= FIELDS[collection]:
            raise HTTPException(422, "Unrecognized sync fields.")
        for field, value in row.items():
            if not isinstance(value, (str, int, bool)) or (isinstance(value, str) and len(value) > 4096):
                raise HTTPException(422, "Invalid sync field value.")
            if field == "url":
                try:
                    address = urlsplit(value) if isinstance(value, str) else None
                    host = (address.hostname or "").rstrip(".") if address else ""
                    if (not address or address.scheme not in {"http", "https"} or not host or address.username or
                            address.password or host == "onion" or host.endswith(".onion") or address.query or address.fragment):
                        raise ValueError
                except ValueError:
                    raise HTTPException(422, "Only plain web URLs are accepted.") from None
            if field == "query" and (not isinstance(value, str) or len(value) > 512 or ".onion" in value.lower()):
                raise HTTPException(422, "Invalid search query.")


app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)


@app.middleware("http")
async def no_storage(request, next_handler):
    response = await next_handler(request)
    response.headers["Cache-Control"] = "no-store"
    return response


@app.post("/v1/consent", status_code=204)
async def consent(request: Incoming, authorization: str | None = Header(None)):
    if await bounded_json(request) != {"enabled": True}:
        raise HTTPException(422, "Explicit sync consent is required.")
    await run_in_threadpool(supabase, "POST", "zovik_sync_consent", authorization, {"on_conflict": "owner"},
                            {}, "resolution=ignore-duplicates,return=minimal")
    return Response(status_code=204)


@app.delete("/v1/consent", status_code=204)
def revoke(authorization: str | None = Header(None)):
    supabase("DELETE", "zovik_sync_consent", authorization, {"owner": "not.is.null"}, prefer="return=minimal")
    return Response(status_code=204)


@app.get("/v1/devices/{device}/{collection}")
def read(device: UUID, collection: Collection, authorization: str | None = Header(None)):
    result = supabase("GET", "zovik_sync_records", authorization,
                      {"device": f"eq.{device}", "collection": f"eq.{collection}", "select": "payload,updated_at", "limit": "1"})
    if not isinstance(result, list) or not result:
        raise HTTPException(404, "No synchronized record.")
    return result[0]


@app.put("/v1/devices/{device}/{collection}", status_code=204)
async def write(device: UUID, collection: Collection, request: Incoming, authorization: str | None = Header(None)):
    payload = await bounded_json(request)
    validate_payload(collection, payload)
    await run_in_threadpool(
        supabase, "POST", "zovik_sync_records", authorization, {"on_conflict": "owner,device,collection"},
        {"device": str(device), "collection": collection, "payload": payload, "updated_at": datetime.now(timezone.utc).isoformat()},
        "resolution=merge-duplicates,return=minimal",
    )
    return Response(status_code=204)
