"""Reads the WT09 over Bluetooth and publishes readings to Firestore for the shared dashboard.

Firestore layout (public read, no client writes):
  devices/{device}                  {unit, status, statusAt, latestAt}
  devices/{device}/buckets/{start}  {start, readings: [...]}   one doc per 10 minutes
One write per reading keeps a full day of cooking inside Firestore's free tier.

Usage: .venv/bin/python bridge.py   (settings in config.json; auth via the
bridge-key.json service account key, which can only read/write Firestore)
"""

import asyncio
import json
import logging
import time
from pathlib import Path

from google.cloud import firestore
from google.oauth2 import service_account

import reader

ROOT = Path(__file__).parent
BACKUP_FILE = ROOT / "data" / "readings.jsonl"
BUCKET_SECONDS = 600

log = logging.getLogger("thermo")


class Publisher:
    def __init__(self, cfg: dict):
        creds = service_account.Credentials.from_service_account_file(ROOT / cfg.get("gcp_key_file", "bridge-key.json"))
        self.db = firestore.AsyncClient(project=cfg["gcp_project"], credentials=creds)
        self.device = self.db.collection("devices").document(cfg.get("device_id", "wt09"))
        self.unit = cfg.get("unit", "F")
        self.status = None
        self.pending: set[asyncio.Task] = set()

    def _spawn(self, coro):
        task = asyncio.get_running_loop().create_task(coro)
        self.pending.add(task)
        task.add_done_callback(self._done)

    def _done(self, task: asyncio.Task):
        self.pending.discard(task)
        if not task.cancelled() and task.exception():
            log.warning("firestore write failed: %s", task.exception())

    def on_status(self, status: str):
        if status == self.status:
            return
        log.info("status: %s", status)
        self.status = status
        self._spawn(self.device.set({"unit": self.unit, "status": status, "statusAt": time.time()}, merge=True))

    def on_reading(self, reading: dict):
        BACKUP_FILE.parent.mkdir(exist_ok=True)
        with BACKUP_FILE.open("a") as f:
            f.write(json.dumps(reading, separators=(",", ":")) + "\n")
        start = int(reading["t"] // BUCKET_SECONDS * BUCKET_SECONDS)
        bucket = self.device.collection("buckets").document(str(start))
        self._spawn(bucket.set({"start": start, "readings": firestore.ArrayUnion([reading])}, merge=True))
        temps = ", ".join(f"{p['temp']}" for p in reading["probes"])
        log.info("reading: %s", temps)


async def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    cfg = json.loads((ROOT / "config.json").read_text())
    pub = Publisher(cfg)
    await reader.run(cfg, pub.on_reading, pub.on_status)


if __name__ == "__main__":
    asyncio.run(main())
