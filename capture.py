import asyncio, sys
from bleak import BleakClient, BleakScanner

NOTIFY = "0000ff02-0000-1000-8000-00805f9b34fb"

async def main(n_msgs):
    dev = await BleakScanner.find_device_by_filter(
        lambda d, a: (a.local_name or d.name or "").startswith("TM-WT09"), timeout=15)
    msgs, buf, done = [], bytearray(), asyncio.Event()
    def cb(_, data):
        nonlocal buf
        assert data[0] == 0x4D
        flags, seq, ln = data[1], data[2], data[3]
        buf += data[6:4 + ln] if flags & 0x10 else data[4:4 + ln]
        if not flags & 0x10:
            msgs.append(bytes(buf)); buf = bytearray()
            if len(msgs) >= n_msgs: done.set()
    async with BleakClient(dev) as c:
        await c.start_notify(NOTIFY, cb)
        await asyncio.wait_for(done.wait(), timeout=45)
    with open(sys.argv[2], "wb") as f:
        for m in msgs:
            f.write(len(m).to_bytes(4, "little") + m)
    print("captured", [len(m) for m in msgs])

asyncio.run(main(int(sys.argv[1])))
