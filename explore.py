import asyncio
import sys
from datetime import datetime

from bleak import BleakClient, BleakScanner

NAME_PREFIX = "TM-WT09"


async def main(listen_seconds: float):
    device = await BleakScanner.find_device_by_filter(
        lambda d, adv: (adv.local_name or d.name or "").startswith(NAME_PREFIX), timeout=15
    )
    if not device:
        sys.exit("WT09 not found")
    print(f"Connecting to {device.name} {device.address}")

    async with BleakClient(device) as client:
        notifiable = []
        for service in client.services:
            print(f"[service] {service.uuid}  {service.description}")
            for ch in service.characteristics:
                value = ""
                if "read" in ch.properties:
                    try:
                        raw = await client.read_gatt_char(ch)
                        value = f" = {raw.hex()} {raw!r}"
                    except Exception as e:
                        value = f" (read failed: {e})"
                print(f"   [char] {ch.uuid}  {ch.properties}{value}")
                if "notify" in ch.properties or "indicate" in ch.properties:
                    notifiable.append(ch)

        def handler(ch):
            def cb(_, data: bytearray):
                print(f"{datetime.now():%H:%M:%S.%f}  {ch.uuid[4:8]}  {data.hex()}  {bytes(data)!r}")
            return cb

        for ch in notifiable:
            await client.start_notify(ch, handler(ch))
        print(f"Listening on {len(notifiable)} characteristic(s) for {listen_seconds}s...")
        await asyncio.sleep(listen_seconds)


if __name__ == "__main__":
    asyncio.run(main(float(sys.argv[1]) if len(sys.argv) > 1 else 20))
