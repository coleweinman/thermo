import { useEffect, useMemo, useState } from "react";
import { readingAt, useReadings } from "./useReadings";
import { ProbeCard } from "./components/ProbeCard";
import { LineChart } from "./components/LineChart";
import { ProbeEditor } from "./components/ProbeEditor";
import { HeatMap } from "./components/HeatMap";
import { downloadCsv, readingsCsv } from "./csv";
import { fmtDur, fmtTemp, fmtTime, fmtTimeSec, lookFor } from "./format";
import { useOwner } from "./useOwner";
import { settingsRef, useProbeSettings } from "./useProbeSettings";
import { SessionBar } from "./components/SessionBar";
import { layoutRef, useLayout, type Layout } from "./useLayout";
import { sessionRef, useSessions } from "./useSessions";
import { db } from "./firebase";
import { serverTimestamp, writeBatch } from "firebase/firestore";
import type { ProbeSettings } from "./types";

const RANGES = [
  { label: "1h", hours: 1 },
  { label: "3h", hours: 3 },
  { label: "12h", hours: 12 },
  { label: "All", hours: 0 },
];

function loadRange() {
  try {
    const saved = localStorage.getItem("range-hours");
    return saved == null ? 3 : Number(saved);
  } catch {
    return 3;
  }
}

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function App() {
  const owner = useOwner();
  const { sessions, active } = useSessions();
  const [viewId, setViewId] = useState<string | null>(null);
  // A saved session being replayed; otherwise the live view (the running session, or the last 24 hours).
  const viewing = viewId ? (sessions.find((s) => s.id === viewId && s.endedAt != null) ?? null) : null;
  const ctx = viewing ?? active;
  const [dayAgo] = useState(() => Math.floor((Date.now() / 1000 - 24 * 3600) / 600) * 600);
  const { readings, device, error, loaded } = useReadings(ctx ? ctx.startedAt : dayAgo, viewing ? viewing.endedAt : null);

  const [hours, setHours] = useState(loadRange);
  const [replayHours, setReplayHours] = useState(0);
  const rangeHours = viewing ? replayHours : hours;
  const now = useNow(1000);
  const unit = device.unit ?? "F";
  const latest = readings[readings.length - 1];
  const names = latest?.probes.map((p) => p.name) ?? [];
  // The heat map's replay time; the cards and charts follow it.
  const [heatT, setHeatT] = useState<number | null>(null);

  const configProbes = useProbeSettings();
  const { layout: configLayout, loaded: layoutLoaded } = useLayout();
  const settings = ctx?.probes ?? configProbes;
  const layout = ctx?.layout ?? configLayout;

  // Edits go to the session on screen; live edits also become the defaults the next session starts from.
  const save = async (field: "probes" | "layout", value: ProbeSettings | Layout) => {
    const batch = writeBatch(db);
    if (ctx) batch.update(sessionRef(ctx.id), { [field]: value, updatedAt: serverTimestamp() });
    if (!viewing) {
      if (field === "probes") batch.set(settingsRef(), { probes: value, updatedAt: serverTimestamp() });
      else batch.set(layoutRef(), { ...(value as Layout), updatedAt: serverTimestamp() });
    }
    await batch.commit();
  };

  const view = (id: string | null) => {
    setViewId(id);
    setReplayHours(0);
  };
  const [editing, setEditing] = useState(false);
  const looks = names.map((n, i) => lookFor(settings, n, i));
  const labels = looks.map((l) => l.label);
  const colors = looks.map((l) => l.color);
  const elapsed = latest?.probes.map((p) => p.elapsedSec).filter((s): s is number => s != null) ?? [];
  const cookSec = elapsed.length ? Math.max(...elapsed) : null;

  const visible = useMemo(
    () => {
      if (!rangeHours || !readings.length) return readings;
      const end = readings[readings.length - 1].t;
      return readings.filter((r) => r.t >= end - rangeHours * 3600);
    },
    [readings, rangeHours],
  );
  const targets = useMemo(
    () => [...new Set(latest?.probes.map((p) => p.target).filter((t): t is number => t != null) ?? [])],
    [latest],
  );

  const chooseRange = (h: number) => {
    if (viewing) return setReplayHours(h);
    setHours(h);
    try {
      localStorage.setItem("range-hours", String(h));
    } catch {
      /* storage unavailable */
    }
  };

  const download = () => {
    if (readings.length) downloadCsv(readingsCsv(readings, names, labels, unit), readings[0].t, ctx?.name);
  };

  const age = latest ? now - latest.t : Infinity;
  let statusState = "offline";
  let statusText = "Connecting…";
  if (error) statusText = "Can't reach the data store";
  else if (viewing) {
    statusState = "replay";
    statusText = "Viewing a saved session";
  } else if (age < 45) {
    statusState = "live";
    statusText = `Live · updated ${Math.max(0, Math.round(age))}s ago`;
  } else if (latest && age < 600) {
    statusState = "stale";
    statusText = `No new data for ${fmtDur(age)} · last ${fmtTime(latest.t)}`;
  } else if (latest) statusText = `Offline · last reading ${fmtTime(latest.t)}`;
  else if (loaded) statusText = ctx ? "No readings yet this session" : "No cook in the last 24 hours";

  return (
    <main>
      <header>
        <div>
          <h1>Cook monitor</h1>
          {cookSec != null && <div className="cook-time">Cooking for {fmtDur(cookSec)}</div>}
        </div>
        <div className="status" data-state={statusState}>
          <span className="dot" />
          <span>{statusText}</span>
        </div>
      </header>

      <SessionBar
        sessions={sessions}
        active={active}
        viewing={viewing}
        onView={view}
        canEdit={owner.canEdit}
        liveReadings={viewing ? [] : readings}
        seed={{ probes: settings, layout }}
        now={now}
        names={names}
        colors={colors}
        unit={unit}
      />

      <section className="cards" aria-label="Probes">
        {latest ? (
          (readingAt(visible, heatT) ?? latest).probes.map((p, i) => <ProbeCard key={p.name} probe={p} label={labels[i]} color={colors[i]} unit={unit} />)
        ) : (
          <div className="empty">{!loaded
              ? "Loading…"
              : viewing
                ? "No readings were recorded during this session."
                : "Readings appear here when the thermometer is cooking."}</div>
        )}
      </section>

      <div className="toolbar" role="group" aria-label="Time range">
        <span className="label">Show</span>
        <div className="seg">
          {RANGES.map((r) => (
            <button key={r.label} aria-pressed={rangeHours === r.hours} onClick={() => chooseRange(r.hours)}>
              {r.label}
            </button>
          ))}
        </div>
        {owner.canEdit && names.length > 0 && (
          <button className="btn edit" onClick={() => setEditing(true)}>
            Edit probes
          </button>
        )}
      </div>

      <HeatMap
        readings={visible}
        names={names}
        labels={labels}
        colors={colors}
        unit={unit}
        canEdit={owner.canEdit}
        layout={layout}
        layoutLoaded={layoutLoaded}
        onSaveLayout={(l) => save("layout", l)}
        contextKey={ctx?.id ?? "none"}
        onTimeChange={setHeatT}
      />

      {[
        { field: "temp" as const, title: "Internal temperature", sub: "Probe tip", targets },
        { field: "ambient" as const, title: "Ambient temperature", sub: "Around each probe", targets: [] },
      ].map((c) => (
        <section className="panel" key={c.field}>
          <h2>{c.title}</h2>
          <p className="sub">
            {c.sub}, °{unit}
          </p>
          <div className="legend">
            {names.map((n, i) => (
              <span key={n}>
                <i style={{ background: colors[i] }} />
                {labels[i]}
              </span>
            ))}
          </div>
          <LineChart
            data={visible}
            names={names}
            labels={labels}
            colors={colors}
            field={c.field}
            unit={unit}
            targets={c.targets}
            label={c.title}
            isLatest={visible[visible.length - 1] === latest}
            markerT={heatT}
          />
        </section>
      ))}

      <section className="panel readings">
        <div className="panel-head">
          <div>
            <h2>Readings</h2>
            <p className="sub">
              {readings.length.toLocaleString()} {readings.length === 1 ? "reading" : "readings"} {ctx ? "in this session" : "from the last 24 hours"}
            </p>
          </div>
          <button className="btn" onClick={download} disabled={!readings.length}>
            Download CSV
          </button>
        </div>
        <details>
          <summary>Show the latest 60</summary>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  {names.map((n, i) => (
                    <th key={n}>{labels[i]}</th>
                  ))}
                  {names.map((n, i) => (
                    <th key={`${n}-a`}>{labels[i]} ambient</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {readings
                  .slice(-60)
                  .reverse()
                  .map((r) => (
                    <tr key={r.t}>
                      <td>{fmtTimeSec(r.t)}</td>
                      {names.map((n) => (
                        <td key={n}>{fmtTemp(r.probes.find((p) => p.name === n)?.temp)}</td>
                      ))}
                      {names.map((n) => (
                        <td key={`${n}-a`}>{fmtTemp(r.probes.find((p) => p.name === n)?.ambient)}</td>
                      ))}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <ProbeEditor
        open={editing}
        onClose={() => setEditing(false)}
        names={names}
        settings={settings}
        onSave={(probes) => save("probes", probes)}
      />

      <footer>
        <div>Live from a ThermoMaven WT09 · updates about every 10 seconds</div>
        <div className="account">
          {owner.user ? (
            <>
              {owner.canEdit ? "Signed in as owner" : `${owner.user.email} can't edit this dashboard`} ·{" "}
              <button className="link" onClick={owner.signOut}>
                Sign out
              </button>
            </>
          ) : (
            <button className="link" onClick={owner.signIn}>
              Owner sign-in
            </button>
          )}
          {owner.error && <div className="error">{owner.error}</div>}
        </div>
      </footer>
    </main>
  );
}
