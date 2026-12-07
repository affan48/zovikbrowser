
import os
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]
DATABASE = Path(os.environ.get("ZOVIK_SEARCH_DB", PROJECT / ".runtime" / "search" / "index.sqlite3"))
FRONTEND = Path(os.environ.get("ZOVIK_SEARCH_UI", PROJECT / "dist-search"))
DEFAULT_SEEDS = (
    "https://docs.python.org/3/library/sqlite3.html",
    "https://docs.python.org/3/library/asyncio.html",
    "https://docs.python.org/3/library/pathlib.html",
    "https://fastapi.tiangolo.com/tutorial/",
    "https://sqlite.org/fts5.html",
    "https://www.rfc-editor.org/rfc/rfc9309.html",
)
BOT = "ZOVIKBot"
USER_AGENT = "ZOVIKBot/0.1 (independent search prototype)"
