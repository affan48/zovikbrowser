"""Serve the search API without importing the crawler or archive worker."""
import os
import socket
import sys
from threading import Thread

import uvicorn

from .api import app
from .config import FRONTEND


def serve(managed=False):
    if managed and not (FRONTEND / "index.html").is_file():
        print("ZOVIK Search frontend build is missing.", file=sys.stderr)
        return 1
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            listener.bind(("127.0.0.1", 8742))
        except OSError:
            print("ZOVIK Search could not bind its loopback port. Another listener may already be running.", file=sys.stderr)
            return 1
        listener.listen(64)
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=8742, loop="asyncio", http="h11",
                                               ws="none", lifespan="on", access_log=False, proxy_headers=False,
                                               timeout_graceful_shutdown=2))
        if managed:
            def await_parent():
                try:
                    os.read(sys.stdin.fileno(), 1)
                finally:
                    server.should_exit = True

            Thread(target=await_parent, daemon=True).start()
        server.run(sockets=[listener])
        return 0 if server.started else 1


if __name__ == "__main__":
    raise SystemExit(serve("--managed" in sys.argv[1:]))
