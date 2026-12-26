"""ThermoMaven WT09 Bluetooth LE protocol (reverse engineered from live traffic and the Android app).

Transport is Espressif BluFi over service 0xFFFF: FF01 = write, FF02 = notify.
BluFi frame:  type | frame_ctrl | seq | len | payload[len]
  type 0x4D = data frame, subtype 19 (custom data).
  frame_ctrl 0x10 = fragmented (payload starts with u16 LE bytes remaining, incl. this frame),
             0x04 = direction device->phone. No encryption or checksum is used.
  seq counts frames per direction per connection, starting at 0.
Message:  AA AA | u16 zstd_len | u16 json_len | zstd(json) | crc16(lens+zstd) | crc16(json)
  All integers little endian; crc16 is CRC-16/XMODEM.
The base only reports after a "BT:apply:trust" handshake carrying the owner's account userId.
Temperatures are integer tenths of a degree (734 -> 73.4).
"""

import json
import time
import uuid

import zstandard

SERVICE_UUID = "0000ffff-0000-1000-8000-00805f9b34fb"
WRITE_UUID = "0000ff01-0000-1000-8000-00805f9b34fb"
NOTIFY_UUID = "0000ff02-0000-1000-8000-00805f9b34fb"
NAME_PREFIX = "TM-WT09"
ZSTD_MAGIC = b"\x28\xb5\x2f\xfd"


class Reassembler:
    def __init__(self):
        self._buf = bytearray()

    def feed(self, packet: bytes) -> bytes | None:
        """Feed one notification; returns a complete message when the last packet arrives."""
        if len(packet) < 4 or packet[0] != 0x4D:
            self._buf.clear()
            return None
        flags, length = packet[1], packet[3]
        more = bool(flags & 0x10)
        self._buf += packet[6 : 4 + length] if more else packet[4 : 4 + length]
        if more:
            return None
        msg, self._buf = bytes(self._buf), bytearray()
        return msg


def crc16(data: bytes) -> bytes:
    crc = 0
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else crc << 1
            crc &= 0xFFFF
    return crc.to_bytes(2, "little")


def encode(body: dict) -> bytes:
    raw = json.dumps(body, separators=(",", ":")).encode()
    packed = zstandard.ZstdCompressor(level=3).compress(raw)
    inner = len(packed).to_bytes(2, "little") + len(raw).to_bytes(2, "little") + packed
    return b"\xaa\xaa" + inner + crc16(inner) + crc16(raw)


def frames(message: bytes, first_seq: int, max_frame: int = 200) -> list[bytes]:
    """Split a message into phone->device BluFi custom-data frames."""
    out, pos, seq = [], 0, first_seq
    while pos < len(message):
        chunk_max = max_frame - 6
        chunk = message[pos : pos + chunk_max]
        if 0 < len(message) - pos - len(chunk) <= 2:  # BluFi folds a 1-2 byte tail into this frame
            chunk = message[pos:]
        more = pos + len(chunk) < len(message)
        payload = (len(message) - pos).to_bytes(2, "little") + chunk if more else chunk
        out.append(bytes([0x4D, 0x10 if more else 0x00, seq & 0xFF, len(payload)]) + payload)
        pos += len(chunk)
        seq += 1
    return out


def command(cmd_type: str, cmd_data: dict | None, seq_no: int, device_type: str = "WT09", device_id: str = "") -> dict:
    now_ms = int(time.time() * 1000)
    body = {
        "cmdId": uuid.uuid4().hex,
        "cmdSeqNo": seq_no,
        "cmdType": cmd_type,
        "serverTime": now_ms,
        "serverTimeSecond": now_ms // 1000,
        "deviceId": device_id,
        "deviceType": device_type,
        "protocol": "BT",
    }
    if cmd_data is not None:
        body["cmdData"] = cmd_data
    return body


def apply_trust(user_id: str, seq_no: int, temperature_unit: str = "F") -> dict:
    return command(
        "BT:apply:trust",
        {
            "userId": user_id,
            "deviceModel": "Mac",
            "mode": "direct",
            "lengthUnit": "inch",
            "temperatureUnit": temperature_unit,
            "weightUnit": "oz",
        },
        seq_no,
    )


def decode(message: bytes) -> dict:
    start = message.find(ZSTD_MAGIC)
    if start < 0:
        raise ValueError("no zstd frame in message")
    raw = zstandard.ZstdDecompressor().decompressobj().decompress(message[start:])
    return json.loads(raw)


def summarize(report: dict) -> dict:
    data = report.get("cmdData", {})
    return {
        "time": report.get("deviceTimeSecond"),
        "battery": data.get("batteryValue"),
        "wifiRssi": data.get("wifiRssi"),
        "probes": [
            {
                "name": p.get("probeColor"),
                "state": p.get("cookingState"),
                "battery": p.get("batteryValue"),
                "temp": p["curTemperature"] / 10 if "curTemperature" in p else None,
                "ambient": p["curAmbientTemperature"] / 10 if "curAmbientTemperature" in p else None,
                "target": p["setParams"][0]["setTemperature"] / 10 if p.get("setParams") else None,
                "elapsedSec": p.get("curCookSec"),
                "remainingSec": p.get("curRemainedSec"),
            }
            for p in data.get("probes", [])
        ],
    }
