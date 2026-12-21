"""Summarize controlled PktMon traces without printing unrelated packet payloads."""

import collections
import ipaddress
import json
from pathlib import Path
import struct
import sys


def decode_packet(link, frame):
    if link == 1 and len(frame) >= 14:
        kind = int.from_bytes(frame[12:14], "big")
        frame = frame[14:]
        if kind == 0x8100 and len(frame) >= 4:
            kind = int.from_bytes(frame[2:4], "big")
            frame = frame[4:]
        if kind not in (0x0800, 0x86DD):
            return None
    elif link in (0, 108):
        frame = frame[4:]
    elif link not in (101, 228, 229):
        return None
    if not frame:
        return None
    version = frame[0] >> 4
    if version == 4 and len(frame) >= 20:
        end = (frame[0] & 15) * 4
        protocol = frame[9]
        destination = ipaddress.ip_address(frame[16:20])
    elif version == 6 and len(frame) >= 40:
        end = 40
        protocol = frame[6]
        destination = ipaddress.ip_address(frame[24:40])
    else:
        return None
    transport = frame[end:]
    if not destination.is_loopback or protocol not in (6, 17) or len(transport) < 8:
        return None
    dport = int.from_bytes(transport[2:4], "big")
    traffic = "tcp" if protocol == 6 else "udp"
    if protocol == 17:
        if transport[8:10] == b"ZV":
            traffic = "udp-dns-fixture"
        elif transport[12:16] == bytes.fromhex("2112a442"):
            traffic = "udp-stun"
    return version, dport, traffic


def summarize(filename, port):
    if not filename.exists():
        return None
    offset = 0
    data = filename.read_bytes()
    interfaces = []
    counts = collections.Counter()
    while offset + 12 <= len(data):
        kind, length = struct.unpack_from("<II", data, offset)
        if length < 12 or offset + length > len(data):
            raise ValueError(f"Invalid PCAPNG block in {filename.name}")
        if kind == 0x0A0D0D0A:
            interfaces = []
            if struct.unpack_from("<I", data, offset + 8)[0] != 0x1A2B3C4D:
                raise ValueError("Expected little-endian PktMon output")
        if kind == 1:
            interfaces.append(struct.unpack_from("<H", data, offset + 8)[0])
        if kind == 6:
            interface, _, _, size, _ = struct.unpack_from("<IIIII", data, offset + 8)
            if interface < len(interfaces):
                packet = decode_packet(interfaces[interface], data[offset + 28:offset + 28 + size])
                if packet and packet[1] in (port, port + 1):
                    version, dest, traffic = packet
                    counts[f"IPv{version} {traffic} {dest}"] += 1
        offset += length
    return dict(counts)


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    socks_port = int(sys.argv[2])
    phases = ("control", "worker", "control-dropped", "worker-dropped")
    result = {phase: summarize(directory / (phase + ".pcapng"), socks_port) for phase in phases}
    print(json.dumps(result, indent=2))
