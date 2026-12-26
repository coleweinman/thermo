import { useEffect, useMemo, useRef, useState } from "react";
import type { ProbeKey, Reading } from "../types";
import { fmtTemp, fmtTime, fmtTimeSec } from "../format";

const GAP_SECONDS = 60;
const LABEL_SPACING = 14;

function niceTicks(min: number, max: number, count: number) {
  const raw = (max - min || 1) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const ticks: number[] = [];
  for (let v = Math.floor(min / step) * step; v <= Math.ceil(max / step) * step + step / 2; v += step) {
    ticks.push(+v.toFixed(6));
  }
  return ticks;
}

function timeTicks(t0: number, t1: number, width: number, spacing: number) {
  const steps = [60, 300, 600, 900, 1200, 1800, 3600, 7200, 10800, 21600];
  const want = Math.max(2, Math.floor(width / spacing));
  const step = steps.find((s) => (t1 - t0) / s <= want) ?? 21600;
  const ticks: number[] = [];
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) ticks.push(t);
  return ticks;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

interface Props {
  data: Reading[];
  names: string[];
  labels: string[];
  colors: string[];
  field: ProbeKey;
  unit: string;
  targets?: number[];
  label: string;
  isLatest: boolean;
  /** Time currently shown in the heat map replay, drawn as a vertical line. */
  markerT?: number | null;
}

export function LineChart({ data, names, labels, colors, field, unit, targets = [], label, isLatest, markerT }: Props) {
  const [ref, measured] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const W = Math.max(280, measured);
  const narrow = W < 500;
  const H = narrow ? 220 : 280;
  const m = { top: 12, right: narrow ? 46 : 56, bottom: 26, left: narrow ? 34 : 40 };
  // Narrow charts drop the AM/PM suffix so ticks can sit closer together.
  const tickLabel = (t: number) => (narrow ? fmtTime(t).replace(/\s?[AP]M$/i, "") : fmtTime(t));

  useEffect(() => {
    if (hover == null) return;
    const dismiss = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setHover(null);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [hover, ref]);
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;

  const geo = useMemo(() => {
    if (data.length < 2) return null;
    const t0 = data[0].t;
    const t1 = data[data.length - 1].t;
    let lo = Infinity;
    let hi = -Infinity;
    for (const r of data)
      for (const p of r.probes) {
        const v = p[field];
        if (v != null) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
      }
    for (const tv of targets) hi = Math.max(hi, tv);
    const pad = Math.max(2, (hi - lo) * 0.08);
    const yt = niceTicks(lo - pad, hi + pad, 4);
    const y0 = yt[0];
    const y1 = yt[yt.length - 1];
    const x = (t: number) => m.left + ((t - t0) / (t1 - t0 || 1)) * iw;
    const y = (v: number) => m.top + ih - ((v - y0) / (y1 - y0 || 1)) * ih;

    const paths = names.map((name) => {
      let d = "";
      let prevT: number | null = null;
      for (const r of data) {
        const v = r.probes.find((q) => q.name === name)?.[field];
        if (v == null) {
          prevT = null;
          continue;
        }
        d += `${prevT == null || r.t - prevT > GAP_SECONDS ? "M" : "L"}${x(r.t).toFixed(1)},${y(v).toFixed(1)}`;
        prevT = r.t;
      }
      return d;
    });

    const last = data[data.length - 1];
    const ends = isLatest
      ? names
          .map((name, i) => ({ i, v: last.probes.find((q) => q.name === name)?.[field] ?? null }))
          .filter((e): e is { i: number; v: number } => e.v != null)
          .map((e) => ({ ...e, py: y(e.v) }))
          .sort((a, b) => a.py - b.py)
      : [];
    return { t0, t1, yt, y0, x, y, paths, ends };
  }, [data, names, field, targets, iw, ih, m.left, m.top, isLatest]);

  if (!geo) {
    return (
      <div ref={ref} className="chart">
        <div className="empty">The chart appears after a couple of readings.</div>
      </div>
    );
  }

  const { t0, t1, yt, y0, x, y, paths, ends } = geo;
  const hovered = hover != null ? data[hover] : null;

  const onPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const tt = t0 + ((px - m.left) / iw) * (t1 - t0);
    let best = 0;
    for (let k = 1; k < data.length; k++) if (Math.abs(data[k].t - tt) < Math.abs(data[best].t - tt)) best = k;
    setHover(best);
  };

  const hx = hovered ? x(hovered.t) : 0;
  const tipLeft = hx + 12 + 180 > W ? undefined : hx + 12;
  const tipRight = tipLeft === undefined ? W - hx + 12 : undefined;

  return (
    <div ref={ref} className="chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        height={H}
        role="img"
        aria-label={`${label} over time`}
        onPointerMove={onPointer}
        onPointerDown={onPointer}
        onPointerLeave={(e) => {
          // On touch the finger lifting fires pointerleave; keep the tooltip until a tap elsewhere.
          if (e.pointerType === "mouse") setHover(null);
        }}
      >
        {yt.map((v) => (
          <g key={v}>
            <line x1={m.left} x2={m.left + iw} y1={y(v)} y2={y(v)} stroke={v === y0 ? "var(--axis)" : "var(--grid)"} />
            <text x={m.left - 8} y={y(v) + 4} textAnchor="end">
              {v}°
            </text>
          </g>
        ))}
        {timeTicks(t0, t1, iw, narrow ? 56 : 90).map((t) => (
          <text key={t} x={x(t)} y={H - 6} textAnchor="middle">
            {tickLabel(t)}
          </text>
        ))}
        {targets.map((tv) => (
          <g key={tv}>
            <line x1={m.left} x2={m.left + iw} y1={y(tv)} y2={y(tv)} stroke="var(--text-secondary)" opacity={0.6} />
            <text x={m.left + 4} y={y(tv) - 5}>
              Target {tv.toFixed(0)}°
            </text>
          </g>
        ))}
        {markerT != null && markerT >= t0 && markerT <= t1 && (
          <line className="replay-marker" x1={x(markerT)} x2={x(markerT)} y1={m.top} y2={m.top + ih} />
        )}
        {paths.map((d, i) => (
          <path key={names[i]} d={d} fill="none" stroke={colors[i]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {ends.map((e, k) => {
          const clear =
            (k === 0 || e.py - ends[k - 1].py >= LABEL_SPACING) &&
            (k === ends.length - 1 || ends[k + 1].py - e.py >= LABEL_SPACING);
          return (
            <g key={e.i}>
              <circle cx={x(t1)} cy={e.py} r={4} fill={colors[e.i]} stroke="var(--surface-1)" strokeWidth={2} />
              {clear && (
                <text className="end" x={x(t1) + 8} y={e.py + 4}>
                  {fmtTemp(e.v)}°
                </text>
              )}
            </g>
          );
        })}
        {hovered && (
          <g>
            <line x1={hx} x2={hx} y1={m.top} y2={m.top + ih} stroke="var(--axis)" />
            {names.map((name, i) => {
              const v = hovered.probes.find((q) => q.name === name)?.[field];
              return v == null ? null : (
                <circle key={name} cx={hx} cy={y(v)} r={4} fill={colors[i]} stroke="var(--surface-1)" strokeWidth={2} />
              );
            })}
          </g>
        )}
        <rect x={m.left} y={m.top} width={iw} height={ih} fill="transparent" />
      </svg>
      {hovered && (
        <div
          className="tip"
          style={{ top: m.top, left: tipLeft !== undefined ? `${(tipLeft / W) * 100}%` : undefined, right: tipRight !== undefined ? `${(tipRight / W) * 100}%` : undefined }}
        >
          <div className="t">{fmtTimeSec(hovered.t)}</div>
          {names.map((name, i) => {
            const v = hovered.probes.find((q) => q.name === name)?.[field];
            return v == null ? null : (
              <div className="row" key={name}>
                <span className="swatch" style={{ background: colors[i] }} />
                {labels[i]}
                <b>
                  {fmtTemp(v)}°{unit}
                </b>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
