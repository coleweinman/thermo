import type { Probe } from "../types";
import { fmtDur, fmtTemp } from "../format";

interface Props {
  probe: Probe;
  label: string;
  color: string;
  unit: string;
}

export function ProbeCard({ probe, label, color, unit }: Props) {
  const { temp, target } = probe;
  const done = temp != null && target != null && temp >= target;
  const pct = temp != null && target ? Math.max(0, Math.min(100, (temp / target) * 100)) : 0;
  const lowBattery = probe.battery != null && probe.battery <= 20;

  return (
    <article className="card" aria-label={label}>
      <div className="card-head">
        <span className="swatch" style={{ background: color }} />
        <span className="name">{label}</span>
        <span className="state">{done ? <span className="ready">Ready</span> : probe.state}</span>
      </div>
      <div className="temp">
        {fmtTemp(temp)}
        <span className="unit">°{unit}</span>
      </div>
      <div
        className="meter"
        role="meter"
        aria-label="Progress to target"
        aria-valuemin={0}
        aria-valuemax={target ?? 0}
        aria-valuenow={temp ?? 0}
      >
        <div style={{ width: `${pct}%`, background: color }} />
      </div>
      <div className="meter-label">
        <span>
          {Math.round(pct)}%<span className="long"> of target</span>
        </span>
        <span>Target {target != null ? `${target.toFixed(0)}°` : "–"}</span>
      </div>
      <dl className="facts">
        <dt>Time left</dt>
        <dd>{fmtDur(probe.remainingSec)}</dd>
        <dt>Ambient</dt>
        <dd>{fmtTemp(probe.ambient)}°</dd>
        <dt className="secondary">Cooking for</dt>
        <dd className="secondary">{fmtDur(probe.elapsedSec)}</dd>
        <dt className={lowBattery ? undefined : "secondary"}>Battery</dt>
        <dd className={lowBattery ? undefined : "secondary"}>{probe.battery ?? "–"}%</dd>
      </dl>
    </article>
  );
}
