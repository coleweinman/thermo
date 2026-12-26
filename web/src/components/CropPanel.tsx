import { useEffect, useMemo, useState } from "react";
import type { Reading } from "../types";
import type { Session } from "../useSessions";
import { fetchReadings } from "../useReadings";
import { cropSession } from "../sessionActions";
import { fmtDur, fmtTime } from "../format";

interface Props {
  session: Session;
  names: string[];
  colors: string[];
  unit: string;
  onClose: () => void;
}

// Show this much on either side of the current window, so a crop can be widened again later.
const PAD = 3 * 3600;
const W = 1000;
const H = 120;
const MIN_LENGTH = 60;

const fmtWhen = (t: number) =>
  new Date(t * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function CropPanel({ session, names, colors, unit, onClose }: Props) {
  const end0 = session.endedAt ?? Date.now() / 1000;
  const [data, setData] = useState<Reading[] | null>(null);
  const [range, setRange] = useState<[number, number]>([session.startedAt, end0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchReadings(session.startedAt - PAD, end0 + PAD)
      .then(setData)
      .catch(() => setError("Couldn't load the readings."));
    // Load once per session; later edits to the window shouldn't refetch mid-crop.
  }, [session.id]);

  const d0 = Math.min(session.startedAt, data?.[0]?.t ?? session.startedAt);
  const d1 = Math.max(end0, data?.[data.length - 1]?.t ?? end0);
  const x = (t: number) => ((t - d0) / (d1 - d0 || 1)) * W;

  const lines = useMemo(() => {
    if (!data?.length) return [];
    let lo = Infinity;
    let hi = -Infinity;
    for (const r of data)
      for (const p of r.probes)
        if (p.temp != null) {
          lo = Math.min(lo, p.temp);
          hi = Math.max(hi, p.temp);
        }
    const y = (v: number) => H - 6 - ((v - lo) / (hi - lo || 1)) * (H - 12);
    return names.map((n) => {
      let d = "";
      let prev: number | null = null;
      for (const r of data) {
        const v = r.probes.find((p) => p.name === n)?.temp;
        if (v == null) {
          prev = null;
          continue;
        }
        d += `${prev == null || r.t - prev > 60 ? "M" : "L"}${x(r.t).toFixed(1)},${y(v).toFixed(1)}`;
        prev = r.t;
      }
      return d;
    });
  }, [data, names, d0, d1]);

  const [start, end] = range;
  const inside = data?.filter((r) => r.t >= start && r.t <= end).length ?? 0;

  // "Cooking" = any probe clearly above room temperature.
  const trimToCooking = () => {
    if (!data?.length) return;
    const hot = unit === "C" ? 32 : 90;
    const active = data.filter((r) => r.probes.some((p) => p.temp != null && p.temp >= hot));
    if (active.length) setRange([Math.floor(active[0].t), Math.ceil(active[active.length - 1].t)]);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await cropSession(session.id, Math.round(start), Math.round(end));
      onClose();
    } catch (e) {
      setError(
        (e as { code?: string }).code === "permission-denied"
          ? "Only the dashboard owner can crop sessions."
          : "Couldn't save. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="crop">
      <div className="crop-head">
        <div>
          <h3>Crop “{session.name}”</h3>
          <p className="sub">
            Drag the handles to the part of the cook you want to keep. Nothing is deleted, so you can widen it again later.
          </p>
        </div>
        <button className="btn" onClick={trimToCooking} disabled={!data?.length}>
          Trim to cooking
        </button>
      </div>

      <div className="crop-chart">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Probe temperatures across the session">
          {lines.map((d, i) => (
            <path key={names[i]} d={d} fill="none" stroke={colors[i]} strokeWidth={2} vectorEffect="non-scaling-stroke" />
          ))}
          <rect className="crop-out" x={0} y={0} width={Math.max(0, x(start))} height={H} />
          <rect className="crop-out" x={x(end)} y={0} width={Math.max(0, W - x(end))} height={H} />
          <line className="crop-edge" x1={x(start)} x2={x(start)} y1={0} y2={H} />
          <line className="crop-edge" x1={x(end)} x2={x(end)} y1={0} y2={H} />
        </svg>
        {!data && <div className="crop-loading">Loading readings…</div>}
      </div>

      <div className="crop-sliders">
        <div className="track" />
        <div
          className="sel"
          style={{
            left: `calc(9px + (100% - 18px) * ${x(start) / W})`,
            width: `calc((100% - 18px) * ${(x(end) - x(start)) / W})`,
          }}
        />
        <input
          type="range"
          aria-label="Session start"
          min={Math.floor(d0)}
          max={Math.ceil(d1)}
          step={60}
          value={Math.round(start)}
          onChange={(e) => setRange([Math.min(Number(e.target.value), end - MIN_LENGTH), end])}
        />
        <input
          type="range"
          aria-label="Session end"
          min={Math.floor(d0)}
          max={Math.ceil(d1)}
          step={60}
          value={Math.round(end)}
          onChange={(e) => setRange([start, Math.max(Number(e.target.value), start + MIN_LENGTH)])}
        />
      </div>

      <div className="crop-readout">
        <span>
          Start <b>{fmtWhen(start)}</b>
        </span>
        <span>
          End <b>{fmtTime(end)}</b>
        </span>
        <span>
          Length <b>{fmtDur(end - start)}</b>
        </span>
        <span>{inside.toLocaleString()} readings</span>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="crop-actions">
        <button className="btn link" onClick={() => setRange([session.startedAt, end0])}>
          Reset
        </button>
        <span className="spacer" />
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary" onClick={save} disabled={busy || !data}>
          {busy ? "Saving…" : "Save crop"}
        </button>
      </div>
    </div>
  );
}
