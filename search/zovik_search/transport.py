
import http.client
import socket
import ssl
import time
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
from threading import Timer
from urllib.parse import urljoin, urlsplit

from protego import Protego

from .config import BOT, USER_AGENT
from .index import connection
from .urls import PolicyError, normalize, origin, pin

DocumentLimit = 1_500_000
RobotsLimit = 512_000
Redirects = {301, 302, 303, 307, 308}
TLS = ssl.create_default_context()


class FetchError(PolicyError):
    def __init__(self, reason: str, remove: bool = False):
        super().__init__(reason)
        self.remove = remove


@dataclass
class Resource:
    url: str
    status: int
    headers: list[tuple[str, str]]
    body: bytes
    sitemaps: tuple[str, ...] = ()


class PinnedConnection(http.client.HTTPConnection):
    def __init__(self, host, port, targets, deadline, https):
        super().__init__(host, port)
        self.targets = targets
        self.deadline = deadline
        self.https = https

    def connect(self):
        error = None
        for family, address in self.targets:
            sock = socket.socket(family, socket.SOCK_STREAM)
            try:
                sock.settimeout(min(4, remaining(self.deadline)))
                sock.connect(address)
                if self.https:
                    sock.settimeout(remaining(self.deadline))
                    sock = TLS.wrap_socket(sock, server_hostname=self.host)
                sock.settimeout(remaining(self.deadline))
                # A validated numerical sockaddr is used directly, with no second DNS lookup.
                self.sock = sock
                return
            except ssl.SSLCertVerificationError:
                sock.close()
                raise
            except OSError as exc:
                sock.close()
                error = exc
        raise error or OSError("no public address could be reached")


def remaining(deadline):
    available = deadline - time.monotonic()
    if available <= 0:
        raise TimeoutError("request deadline")
    return available


class Transport:
    """One bounded, credential-free outbound transport per crawl process."""

    def __init__(self, budget, delay=1.0, timeout=12, database=None):
        self.budget = budget
        self.delay = max(delay, 1.0)
        self.timeout = timeout
        self.requests = 0
        self.robots = {}
        self.next_request = {}
        self.host_counts = {}
        self.database = database
        self.max_host_requests = 30

    def _defer_host(self, host, seconds):
        self.next_request[host] = max(self.next_request.get(host, 0), time.monotonic() + seconds)
        if self.database and seconds > self.delay:
            with connection(self.database) as db:
                db.execute("""
                    INSERT INTO host_cooldowns(host, until) VALUES (?,?)
                    ON CONFLICT(host) DO UPDATE SET until=max(until, excluded.until)
                """, (host, time.time() + seconds))

    def _read(self, url, limit, interval, deadline, purpose):
        if self.requests >= self.budget:
            raise FetchError("request budget exhausted")
        parts = urlsplit(url)
        host = parts.hostname
        count = self.host_counts.get(host, 0)
        if count >= self.max_host_requests:
            raise FetchError("host request budget exhausted")
        if self.database and host not in self.next_request:
            with connection(self.database) as db:
                saved = db.execute("SELECT until FROM host_cooldowns WHERE host=?", (host,)).fetchone()
            if saved:
                self.next_request[host] = time.monotonic() + max(0, saved[0] - time.time())
        wait = self.next_request.get(host, 0) - time.monotonic()
        if wait > 0:
            if wait >= remaining(deadline):
                raise FetchError("host rate limit exceeds request deadline")
            time.sleep(wait)
        self.requests += 1
        self.host_counts[host] = count + 1
        port = 443 if parts.scheme == "https" else 80
        conn = timer = response = None
        try:
            targets = pin(host, port, min(4, remaining(deadline)))
            conn = PinnedConnection(host, port, targets, deadline, parts.scheme == "https")
            conn.connect()
            sock = conn.sock

            def abort():
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass

            timer = Timer(remaining(deadline), abort)
            timer.daemon = True
            timer.start()
            conn.request("GET", parts.path, headers={
                "User-Agent": USER_AGENT, "Accept": "text/html, application/xhtml+xml, text/plain, application/xml, text/xml",
                "Accept-Encoding": "identity", "Connection": "close",
            })
            response = conn.getresponse()
            headers, status = response.getheaders(), response.status
            if status in (429, 503):
                self._defer_host(host, retry_seconds(response.getheader("Retry-After", "")))
            body = b""
            if status == 200:
                media = response.getheader("Content-Type", "").split(";", 1)[0].strip().lower()
                permitted = {
                    "robots": {"text/plain", ""},
                    "sitemap": {"application/xml", "text/xml", "application/x-xml", "text/plain"},
                    "page": {"text/html", "application/xhtml+xml"},
                }
                if media not in permitted[purpose]:
                    raise FetchError("unexpected content type")
                if response.getheader("Content-Encoding", "identity").lower() != "identity":
                    raise FetchError("encoded responses are unsupported")
                size = response.getheader("Content-Length")
                if size and (not size.isdecimal() or int(size) > limit):
                    raise FetchError("response too large")
                # read1 returns after at most one underlying read, permitting a wall-clock check per chunk.
                chunks = bytearray()
                while len(chunks) <= limit:
                    remaining(deadline)
                    chunk = response.read1(min(65536, limit + 1 - len(chunks)))
                    if not chunk:
                        break
                    chunks.extend(chunk)
                remaining(deadline)
                if len(chunks) > limit:
                    raise FetchError("response too large")
                if size and len(chunks) != int(size):
                    raise FetchError("incomplete response")
                body = bytes(chunks)
            return Resource(url, status, headers, body)
        except (OSError, http.client.HTTPException) as error:
            raise FetchError("network failure: " + type(error).__name__) from error
        finally:
            if timer:
                timer.cancel()
            if response:
                response.close()
            if conn:
                conn.close()
            self._defer_host(host, interval)

    def _robots(self, url, deadline):
        key = origin(url)
        if key not in self.robots:
            resource = self._read(key + "/robots.txt", RobotsLimit, self.delay, deadline, "robots")
            for _ in range(5):
                if resource.status not in Redirects:
                    break
                location = header(resource, "location")
                target = normalize(urljoin(resource.url, location)) if location else ""
                if not target or origin(target) != key:
                    raise FetchError("robots redirect must remain on the same origin")
                resource = self._read(target, RobotsLimit, self.delay, deadline, "robots")
            if resource.status == 200:
                robots = Protego.parse(resource.body.decode("utf-8-sig", "replace"))
            elif resource.status in {404, 410}:
                robots = Protego.parse("")
            else:
                raise FetchError("robots policy unavailable")
            interval = max(self.delay, robots.crawl_delay(BOT) or 0)
            rate = robots.request_rate(BOT)
            if rate and rate.requests > 0:
                interval = max(interval, rate.seconds / rate.requests)
            host = urlsplit(url).hostname
            self._defer_host(host, interval)
            self.robots[key] = robots, interval
        return self.robots[key]

    def get(self, address, purpose):
        deadline = time.monotonic() + self.timeout
        url = normalize(address)
        for _ in range(6):
            robots, interval = self._robots(url, deadline)
            if not robots.can_fetch(url, BOT):
                raise FetchError("robots denied", remove=url == address)
            resource = self._read(url, DocumentLimit, interval, deadline, purpose)
            if resource.status not in Redirects:
                if resource.status in {401, 403, 404, 410}:
                    raise FetchError(f"HTTP {resource.status}", remove=url == address)
                if resource.status != 200:
                    raise FetchError(f"HTTP {resource.status}")
                resource.sitemaps = tuple(robots.sitemaps)[:8]
                return resource
            location = header(resource, "location")
            if not location:
                break
            next_url = normalize(urljoin(url, location))
            if urlsplit(url).scheme == "https" and urlsplit(next_url).scheme != "https":
                raise FetchError("HTTPS downgrade redirect blocked")
            url = next_url
        raise FetchError("redirect limit exceeded")


def header(resource, name):
    return next((value for key, value in resource.headers if key.lower() == name), "")


def retry_seconds(value):
    try:
        seconds = float(value) if value.isdecimal() else parsedate_to_datetime(value).timestamp() - time.time()
    except (ValueError, TypeError, OverflowError):
        seconds = 60
    return max(1, seconds)
