import { useEffect, useState } from "react";
import { collection, doc, getDocs, onSnapshot, orderBy, query, where, type QueryConstraint } from "firebase/firestore";
import { DEVICE_ID, db } from "./firebase";
import type { DeviceDoc, Reading } from "./types";

const BUCKET_SECONDS = 600;

/** Readings in [from, to]; `to` null means "still going" (live). */
export function useReadings(from: number, to: number | null) {
  const [readings, setReadings] = useState<Reading[]>([]);
  const [device, setDevice] = useState<DeviceDoc>({});
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const deviceRef = doc(db, "devices", DEVICE_ID);
    const constraints: QueryConstraint[] = [where("start", ">=", Math.floor(from / BUCKET_SECONDS) * BUCKET_SECONDS)];
    if (to != null) constraints.push(where("start", "<=", to));
    const buckets = query(collection(deviceRef, "buckets"), ...constraints, orderBy("start"));
    setLoaded(false);
    const onError = (e: Error) => setError(e.message);

    const stopDevice = onSnapshot(deviceRef, (snap) => setDevice((snap.data() as DeviceDoc) ?? {}), onError);
    const stopBuckets = onSnapshot(
      buckets,
      (snap) => {
        const all = snap.docs
          .flatMap((d) => (d.data().readings as Reading[]) ?? [])
          .filter((r) => r.t >= from && (to == null || r.t <= to));
        all.sort((a, b) => a.t - b.t);
        setReadings(all);
        setLoaded(true);
      },
      onError,
    );
    return () => {
      stopDevice();
      stopBuckets();
    };
  }, [from, to]);

  return { readings, device, error, loaded };
}

/** Latest reading at or before t. */
export function readingAt(readings: Reading[], t: number | null) {
  if (!readings.length) return undefined;
  if (t == null) return readings[readings.length - 1];
  let lo = 0;
  let hi = readings.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (readings[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return readings[lo];
}

/** One-off fetch of the readings in [from, to]. */
export async function fetchReadings(from: number, to: number) {
  const buckets = collection(db, "devices", DEVICE_ID, "buckets");
  const snap = await getDocs(
    query(buckets, where("start", ">=", Math.floor(from / BUCKET_SECONDS) * BUCKET_SECONDS), where("start", "<=", to), orderBy("start")),
  );
  const all = snap.docs.flatMap((d) => (d.data().readings as Reading[]) ?? []).filter((r) => r.t >= from && r.t <= to);
  return all.sort((a, b) => a.t - b.t);
}
