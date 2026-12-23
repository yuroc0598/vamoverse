from __future__ import annotations

import ipaddress
import re
from urllib.parse import urlsplit

from app.core import settings

CLOUD_METADATA_HOSTS = frozenset(
    {
        "metadata.google.internal",
        "metadata.goog",
        "metadata",
        "instance-data",
        "instance-data.ec2.internal",
    }
)


def _strip_brackets(host: str) -> str:
    if len(host) >= 2 and host.startswith("[") and host.endswith("]"):
        return host[1:-1]
    return host


def _strip_port(host: str) -> str:
    if host.startswith("["):
        end = host.find("]")
        if end < 0:
            return host
        return host[: end + 1]
    first = host.find(":")
    if first < 0:
        return host
    if host.find(":", first + 1) != -1:
        return host
    return host[:first]


def _strip_zone(host: str) -> str:
    zone = host.find("%")
    if zone < 0:
        return host
    return host[:zone]


def _strip_trailing_dot(host: str) -> str:
    return re.sub(r"\.+$", "", host)


def _looks_like_ipv4(host: str) -> bool:
    return re.fullmatch(r"\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}", host) is not None


def _ipv4_to_uint32(ip: str) -> int:
    parts = ip.split(".")
    return ((int(parts[0]) << 24) | (int(parts[1]) << 16) | (int(parts[2]) << 8) | int(parts[3])) & 0xFFFFFFFF


def _in_ipv4_range(value: int, prefix: int, length: int) -> bool:
    if length == 0:
        return True
    mask = 0xFFFFFFFF if length == 32 else ((-1 << (32 - length)) & 0xFFFFFFFF)
    return (value & mask) == (prefix & mask)


def _range(prefix: str, length: int) -> tuple[int, int]:
    return (_ipv4_to_uint32(prefix), length)


_IPV4_RANGES: list[tuple[str, list[tuple[int, int]]]] = [
    ("loopback", [_range("127.0.0.0", 8)]),
    ("private", [_range("10.0.0.0", 8), _range("172.16.0.0", 12), _range("192.168.0.0", 16)]),
    ("linkLocal", [_range("169.254.0.0", 16)]),
    ("sharedAddressSpace", [_range("100.64.0.0", 10)]),
    ("documentation", [_range("192.0.2.0", 24), _range("198.51.100.0", 24), _range("203.0.113.0", 24)]),
    ("benchmarking", [_range("198.18.0.0", 15)]),
    ("multicast", [_range("224.0.0.0", 4)]),
    (
        "reserved",
        [_range("0.0.0.0", 8), _range("192.0.0.0", 24), _range("192.88.99.0", 24), _range("240.0.0.0", 4)],
    ),
]


def _classify_ipv4(ip: str) -> str:
    if ip == "0.0.0.0":
        return "unspecified"
    if ip == "255.255.255.255":
        return "broadcast"
    value = _ipv4_to_uint32(ip)
    for kind, ranges in _IPV4_RANGES:
        for prefix, length in ranges:
            if _in_ipv4_range(value, prefix, length):
                return kind
    return "public"


def _extract_embedded_6to4(expanded: str) -> str | None:
    try:
        first = int(expanded[5:9], 16)
        second = int(expanded[10:14], 16)
    except ValueError:
        return None
    combined = ((first << 16) | second) & 0xFFFFFFFF
    return f"{(combined >> 24) & 255}.{(combined >> 16) & 255}.{(combined >> 8) & 255}.{combined & 255}"


def _extract_embedded_trailing(expanded: str) -> str | None:
    try:
        first = int(expanded[30:34], 16)
        second = int(expanded[35:39], 16)
    except ValueError:
        return None
    combined = ((first << 16) | second) & 0xFFFFFFFF
    return f"{(combined >> 24) & 255}.{(combined >> 16) & 255}.{(combined >> 8) & 255}.{combined & 255}"


def _classify_ipv6(expanded: str) -> str:
    if expanded == "0000:0000:0000:0000:0000:0000:0000:0000":
        return "unspecified"
    if expanded == "0000:0000:0000:0000:0000:0000:0000:0001":
        return "loopback"
    first_byte = int(expanded[0:2], 16)
    second_byte = int(expanded[2:4], 16)
    if first_byte == 255:
        return "multicast"
    if first_byte == 254 and (second_byte & 192) == 128:
        return "linkLocal"
    if (first_byte & 254) == 252:
        return "private"
    if expanded.startswith("0064:ff9b:0000:0000:0000:0000:"):
        embedded = _extract_embedded_trailing(expanded)
        return "public" if embedded is not None and _classify_ipv4(embedded) == "public" else "reserved"
    if (first_byte & 224) != 32:
        return "reserved"
    if expanded.startswith("2001:0db8:"):
        return "documentation"
    if expanded.startswith("3fff:0"):
        return "documentation"
    if expanded.startswith("2001:0002:0000:"):
        return "benchmarking"
    if expanded.startswith("2001:0000:"):
        return "reserved"
    if expanded.startswith("2002:"):
        embedded = _extract_embedded_6to4(expanded)
        if embedded is not None and _classify_ipv4(embedded) != "public":
            return "reserved"
    return "public"


def is_valid_ip(value: str) -> bool:
    try:
        ipaddress.ip_address(value)
    except ValueError:
        return False
    return True


def app_origin() -> str:
    parts = urlsplit(settings.app_url())
    host = (parts.hostname or "").lower()
    port = parts.port
    default = (parts.scheme == "https" and port == 443) or (parts.scheme == "http" and port == 80)
    suffix = "" if port is None or default else f":{port}"
    return f"{parts.scheme}://{host}{suffix}"


def normalize_ip(value: str) -> str:
    lowered = value.lower()
    try:
        parsed4 = ipaddress.IPv4Address(lowered)
    except (ValueError, ipaddress.AddressValueError):
        parsed4 = None
    if parsed4 is not None:
        return lowered
    try:
        parsed6 = ipaddress.IPv6Address(lowered.split("%")[0])
    except (ValueError, ipaddress.AddressValueError):
        return lowered
    if parsed6.ipv4_mapped is not None:
        return str(parsed6.ipv4_mapped)
    return parsed6.exploded


def classify_host(host: str) -> dict[str, str]:
    lowered = _strip_trailing_dot(_strip_zone(_strip_brackets(_strip_port(host.strip())))).lower()
    if lowered == "":
        return {"kind": "reserved", "literal": "fqdn", "canonical": ""}
    if not is_valid_ip(lowered):
        if lowered == "localhost" or lowered.endswith(".localhost"):
            return {"kind": "localhost", "literal": "fqdn", "canonical": lowered}
        if lowered in CLOUD_METADATA_HOSTS:
            return {"kind": "cloudMetadata", "literal": "fqdn", "canonical": lowered}
        return {"kind": "public", "literal": "fqdn", "canonical": lowered}
    if _looks_like_ipv4(lowered):
        return {"kind": _classify_ipv4(lowered), "literal": "ipv4", "canonical": lowered}
    canonical = normalize_ip(lowered)
    if _looks_like_ipv4(canonical):
        return {"kind": _classify_ipv4(canonical), "literal": "ipv4", "canonical": canonical}
    return {"kind": _classify_ipv6(canonical), "literal": "ipv6", "canonical": canonical}


def is_loopback_host(host: str) -> bool:
    kind = classify_host(host)["kind"]
    return kind == "loopback" or kind == "localhost"


def is_loopback_ip(host: str) -> bool:
    return classify_host(host)["kind"] == "loopback"


def is_public_routable_host(host: str) -> bool:
    return classify_host(host)["kind"] == "public"
