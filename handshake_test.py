import asyncio
import sys

from bleak import BleakClient, BleakScanner

import wt09


async def main(user_id: str, listen: float):
    dev = await BleakScanner.find_device_by_filter(
        lambda d, a: (a.local_name or d.name or "").startswith(wt09.NAME_PREFIX), timeout=15
    )
    if not dev:
        sys.exit("WT09 not found")
    reassembler = wt09.Reassembler()
    reports = 0

    def on_notify(_, data: bytearray):
        nonlocal reports
        msg = reassembler.feed(bytes(data))
        if msg is None:
            return
        try:
            body = wt09.decode(msg)
        except Exception as e:
            print("undecodable message:", e, msg[:16].hex(), flush=True)
            return
        if body.get("cmdType", "").endswith("status:report"):
            reports += 1
            temps = [(p["name"], p["temp"]) for p in wt09.summarize(body)["probes"]]
            print("REPORT", temps, flush=True)
        else:
            print("MSG", body.get("cmdType"), body.get("cmdData"), flush=True)

    async with BleakClient(dev, timeout=20) as client:
        print("connected", dev.name, "mtu", client.mtu_size, flush=True)
        await client.start_notify(wt09.NOTIFY_UUID, on_notify)
        seq = 0
        for frame in wt09.frames(wt09.encode(wt09.apply_trust(user_id, 1)), seq):
            await client.write_gatt_char(wt09.WRITE_UUID, frame, response=True)
            seq += 1
        print(f"sent BT:apply:trust in {seq} frame(s)", flush=True)
        await asyncio.sleep(listen)
        if reports == 0:
            for frame in wt09.frames(wt09.encode(wt09.command("device:status:request", {}, 2)), seq):
                await client.write_gatt_char(wt09.WRITE_UUID, frame, response=True)
                seq += 1
            print("no reports yet; sent device:status:request", flush=True)
            await asyncio.sleep(listen)
        print("reports received:", reports)


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1], float(sys.argv[2]) if len(sys.argv) > 2 else 25))
