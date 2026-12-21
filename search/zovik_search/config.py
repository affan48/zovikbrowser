
import os
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]
DATABASE = Path(os.environ.get("ZOVIK_SEARCH_DB", PROJECT / ".runtime" / "search" / "index.sqlite3"))
FRONTEND = Path(os.environ.get("ZOVIK_SEARCH_UI", PROJECT / "dist-search"))
COVERAGE_SEEDS = (
    "https://dropteez.store/",
    "https://aastoreonline.shop/",
    "https://www.python.org/",
    "https://developer.mozilla.org/",
    "https://www.wikipedia.org/",
    "https://en.wikipedia.org/wiki/Online_shopping",
    "https://en.wikipedia.org/wiki/Computer_security",
    "https://www.nist.gov/cybersecurity",
)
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

SEED_GROUPS = {
    "development": DEFAULT_SEEDS + ("https://developer.mozilla.org/",),
    "education": ("https://www.python.org/", "https://www.wikipedia.org/"),
    "security": ("https://owasp.org/", "https://www.nist.gov/cybersecurity",
                 "https://en.wikipedia.org/wiki/Computer_security"),
    "commerce": ("https://dropteez.store/", "https://aastoreonline.shop/",
                 "https://en.wikipedia.org/wiki/Online_shopping"),
}
