"""Keeps a Bluetooth session with the WT09 alive and hands each status report to a callback."""

import asyncio
import logging
import time
from collections.abc import Callable

from bleak import BleakClient, BleakScanner

import wt09

STALE_AFTER = 45  # no report for this long -> ask for one
RECONNECT_AFTER = 90  # still nothing -> drop the connection and start over

log = logging.getLogger("thermo.reader")


def to_reading(report: dict) -> dict:
    """The public subset of a status report: no account ID, no serial numbers."""
    s = wt09.summarize(report)
    return {
        "t": round(time.time(), 1),
        "battery": s["battery"],
        "probes": [
            {k: p[k] for k in ("name", "state", "battery", "temp", "ambient", "target", "elapsedSec", "remainingSec")}
            for p in s["probes"]
        ],
    }


async def run(cfg: dict, on_reading: Callable[[dict], None], on_status: Callable[[str], None]):
    while True:
        try:
            await _session(cfg, on_reading, on_status)
        except Exception as e:
            log.warning("bluetooth session ended: %s", e)
        on_status("searching")
        await asyncio.sleep(5)


async def _session(cfg: dict, on_reading, on_status):
    on_status("searching")
    dev = await BleakScanner.find_device_by_filter(
        lambda d, a: (a.local_name or d.name or "").startswith(wt09.NAME_PREFIX), timeout=20
    )
    if not dev:
        return
    disconnected = asyncio.Event()
    reassembler = wt09.Reassembler()
    last_report = time.time()
    seq = {"frame": 0, "cmd": 1}

    def on_notify(_, data: bytearray):
        nonlocal last_report
        msg = reassembler.feed(bytes(data))
        if msg is None:
            return
        try:
            body = wt09.decode(msg)
        except Exception as e:
            log.debug("undecodable message: %s", e)
            return
        kind = body.get("cmdType", "")
        if kind.endswith("status:report"):
            last_report = time.time()
            on_status("live")
            on_reading(to_reading(body))
        elif kind == "device:cmd:receipt":
            receipt = body.get("cmdData") or {}
            log.info("receipt %s: %s", receipt.get("cmdType"), receipt.get("executeResult"))
            if receipt.get("cmdType") == "BT:apply:trust" and receipt.get("executeResult") != "success":
                log.error("base rejected the handshake; check user_id in config.json")

    async def send(client: BleakClient, body: dict):
        for frame in wt09.frames(wt09.encode(body), seq["frame"]):
            await client.write_gatt_char(wt09.WRITE_UUID, frame, response=True)
            seq["frame"] += 1
        seq["cmd"] += 1

    on_status("connecting")
    async with BleakClient(dev, timeout=20, disconnected_callback=lambda _: disconnected.set()) as client:
        await client.start_notify(wt09.NOTIFY_UUID, on_notify)
        await send(client, wt09.apply_trust(cfg["user_id"], seq["cmd"], cfg.get("unit", "F")))
        on_status("waiting")
        last_report = time.time()
        requested = False
        while not disconnected.is_set():
            await asyncio.sleep(2)
            quiet = time.time() - last_report
            if quiet > RECONNECT_AFTER:
                log.warning("no reports for %ds; reconnecting", quiet)
                return
            if quiet > STALE_AFTER and not requested:
                await send(client, wt09.command("device:status:request", {}, seq["cmd"]))
                requested = True
            elif quiet < STALE_AFTER:
                requested = False
