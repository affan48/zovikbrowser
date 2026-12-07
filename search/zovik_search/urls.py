
import ipaddress
import re
import socket
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote, urlsplit, urlunsplit

_dns_workers = ThreadPoolExecutor(max_workers=3, thread_name_prefix="zovik-dns")
_label = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
_special_v6 = tuple(ipaddress.ip_network(value) for value in ("64:ff9b::/96", "64:ff9b:1::/48", "2002::/16", "2001::/32", "::ffff:0:0/96"))


class PolicyError(ValueError):
    pass


def is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address)
    return (ip.is_global and not ip.is_multicast and not ip.is_reserved and not ip.is_loopback
            and not ip.is_link_local and not ip.is_unspecified
            and (ip.version != 6 or (not ip.scope_id and not any(ip in network for network in _special_v6))))


def normalize(value: str) -> str:
    if (not isinstance(value, str) or not value or len(value) > 2048
            or any(ord(c) < 33 or ord(c) == 127 for c in value) or "\\" in value):
        raise PolicyError("invalid URL")
    try:
        url = urlsplit(value)
        host = (url.hostname or "").rstrip(".").encode("idna").decode("ascii").lower()
        port = url.port
    except (ValueError, UnicodeError) as error:
        raise PolicyError("invalid host") from error
    if url.scheme not in {"http", "https"} or url.username is not None or url.password is not None:
        raise PolicyError("only anonymous HTTP and HTTPS are allowed")
    if "?" in value.split("#", 1)[0]:
        raise PolicyError("query-string URLs are outside the prototype crawl policy")
    expected = 443 if url.scheme == "https" else 80
    if not host or port not in (None, expected):
        raise PolicyError("nonstandard HTTP ports are blocked")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        labels = host.split(".")
        if (len(labels) < 2 or len(host) > 253 or not all(_label.fullmatch(label) for label in labels)
                or labels[-1].isdigit() or labels[-1] in {"localhost", "local", "localdomain", "onion", "internal", "test", "invalid", "example", "lan", "home", "corp"}):
            raise PolicyError("non-public hostname")
    else:
        if not is_public(host):
            raise PolicyError("non-public address")
    authority = f"[{host}]" if ":" in host else host
    path = quote(url.path or "/", safe="/%:@!$&'()*+,;=-._~")
    if "%" in re.sub(r"%[0-9a-fA-F]{2}", "", path):
        raise PolicyError("malformed URL encoding")
    path = re.sub(r"%[0-9a-fA-F]{2}", lambda match: match.group().upper(), path)
    return urlunsplit((url.scheme, authority, path, "", ""))


def origin(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}"


def pin(host: str, port: int, timeout: float = 4):
    """Reject mixed public/private answers and return only immutable numeric socket targets."""
    future = _dns_workers.submit(socket.getaddrinfo, host, port, 0, socket.SOCK_STREAM, socket.IPPROTO_TCP)
    try:
        answers = future.result(timeout=timeout)
    except (OSError, TimeoutError) as error:
        future.cancel()
        raise PolicyError("DNS resolution failed or timed out") from error
    if not answers or any(family not in (socket.AF_INET, socket.AF_INET6) or not is_public(address[0])
                          for family, _, _, _, address in answers):
        raise PolicyError("DNS resolved to a non-public address")
    # Prefer IPv4 on dual-stack systems without working IPv6 egress.
    return sorted({(family, address) for family, _, _, _, address in answers},
                  key=lambda item: item[0] != socket.AF_INET)
