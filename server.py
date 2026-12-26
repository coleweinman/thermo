"""Reads the WT09 over Bluetooth and serves a read-only live dashboard.

Usage: .venv/bin/python server.py   (settings in config.json)
"""

import asyncio
import json
import logging
import time
from pathlib import Path

from aiohttp import web
from bleak import BleakClient, BleakScanner

import wt09

ROOT = Path(__file__).parent
DATA_FILE = ROOT / "data" / "readings.jsonl"
HISTORY_SECONDS = 24 * 3600
STALE_AFTER = 45  # no report for this long -> ask for one
RECONNECT_AFTER = 90  # still nothing -> drop the connection and start over

log = logging.getLogger("thermo")


class State:
    def __init__(self):
        self.readings: list[dict] = []
        self.status = "starting"
        self.subscribers: set[asyncio.Queue] = set()

    def load(self):
        if not DATA_FILE.exists():
            return
        cutoff = time.time() - HISTORY_SECONDS
        with DATA_FILE.open() as f:
            for line in f:
                try:
                    r = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if r.get("t", 0) >= cutoff:
                    self.readings.append(r)
        log.info("loaded %d readings", len(self.readings))

    def add(self, reading: dict):
        self.readings.append(reading)
        cutoff = time.time() - HISTORY_SECONDS
        while self.readings and self.readings[0]["t"] < cutoff:
            self.readings.pop(0)
        DATA_FILE.parent.mkdir(exist_ok=True)
        with DATA_FILE.open("a") as f:
            f.write(json.dumps(reading, separators=(",", ":")) + "\n")
        self.publish({"type": "reading", "reading": reading})

    def set_status(self, status: str):
        if status != self.status:
            log.info("status: %s", status)
            self.status = status
            self.publish({"type": "status", "status": status})

    def publish(self, event: dict):
        for q in list(self.subscribers):
            if q.qsize() < 100:
                q.put_nowait(event)


def to_reading(report: dict) -> dict:
    s = wt09.summarize(report)
    return {
        "t": round(time.time(), 1),
        "battery": s["battery"],
        "probes": [
            {k: p[k] for k in ("name", "state", "battery", "temp", "ambient", "target", "elapsedSec", "remainingSec")}
            for p in s["probes"]
        ],
    }


async def ble_loop(state: State, cfg: dict):
    while True:
        try:
            await ble_session(state, cfg)
        except Exception as e:
            log.warning("bluetooth session ended: %s", e)
        state.set_status("searching")
        await asyncio.sleep(5)


async def ble_session(state: State, cfg: dict):
    state.set_status("searching")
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
            state.add(to_reading(body))
            state.set_status("live")
        elif kind == "device:cmd:receipt":
            data_ = body.get("cmdData") or {}
            log.info("receipt %s: %s", data_.get("cmdType"), data_.get("executeResult"))
            if data_.get("cmdType") == "BT:apply:trust" and data_.get("executeResult") != "success":
                log.error("base rejected the handshake; check user_id in config.json")

    async def send(client: BleakClient, body: dict):
        for frame in wt09.frames(wt09.encode(body), seq["frame"]):
            await client.write_gatt_char(wt09.WRITE_UUID, frame, response=True)
            seq["frame"] += 1
        seq["cmd"] += 1

    state.set_status("connecting")
    async with BleakClient(dev, timeout=20, disconnected_callback=lambda _: disconnected.set()) as client:
        await client.start_notify(wt09.NOTIFY_UUID, on_notify)
        await send(client, wt09.apply_trust(cfg["user_id"], seq["cmd"], cfg.get("unit", "F")))
        state.set_status("waiting")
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


async def index(_):
    return web.FileResponse(ROOT / "static" / "index.html")


async def history(request):
    state: State = request.app["state"]
    return web.json_response({"unit": request.app["cfg"].get("unit", "F"), "status": state.status, "readings": state.readings})


async def stream(request):
    state: State = request.app["state"]
    resp = web.StreamResponse(headers={"Content-Type": "text/event-stream", "Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
    await resp.prepare(request)
    q: asyncio.Queue = asyncio.Queue()
    state.subscribers.add(q)
    try:
        await resp.write(f"data: {json.dumps({'type': 'status', 'status': state.status})}\n\n".encode())
        while True:
            try:
                event = await asyncio.wait_for(q.get(), timeout=15)
                await resp.write(f"data: {json.dumps(event, separators=(',', ':'))}\n\n".encode())
            except asyncio.TimeoutError:
                await resp.write(b": keepalive\n\n")
    except (ConnectionResetError, asyncio.CancelledError):
        pass
    finally:
        state.subscribers.discard(q)
    return resp


async def start_ble(app):
    app["ble"] = asyncio.create_task(ble_loop(app["state"], app["cfg"]))


async def stop_ble(app):
    app["ble"].cancel()


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    cfg = json.loads((ROOT / "config.json").read_text())
    state = State()
    state.load()
    app = web.Application()
    app["cfg"], app["state"] = cfg, state
    app.router.add_get("/", index)
    app.router.add_get("/api/history", history)
    app.router.add_get("/api/stream", stream)
    app.on_startup.append(start_ble)
    app.on_cleanup.append(stop_ble)
    web.run_app(app, host="127.0.0.1", port=cfg.get("port", 8080), print=None)


if __name__ == "__main__":
    main()
