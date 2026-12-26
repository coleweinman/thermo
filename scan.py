import asyncio
import sys

from bleak import BleakScanner


async def main(seconds: float):
    found = await BleakScanner.discover(timeout=seconds, return_adv=True)
    rows = sorted(found.values(), key=lambda da: da[1].rssi, reverse=True)
    for device, adv in rows:
        name = adv.local_name or device.name or "?"
        mfr = {hex(k): v.hex() for k, v in adv.manufacturer_data.items()}
        svc = {k: v.hex() for k, v in adv.service_data.items()}
        print(f"{adv.rssi:>4} dBm  {device.address}  {name}")
        if adv.service_uuids:
            print(f"        services: {adv.service_uuids}")
        if mfr:
            print(f"        manufacturer: {mfr}")
        if svc:
            print(f"        service_data: {svc}")


if __name__ == "__main__":
    asyncio.run(main(float(sys.argv[1]) if len(sys.argv) > 1 else 10))
