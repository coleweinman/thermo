import { useEffect, useRef, useState } from "react";
import type { Reading } from "../types";
import { SESSION_NAME_MAX, type Session } from "../useSessions";
import { deleteSession, endSession, lastRun, renameSession, savePastCook, startSession, type Seed } from "../sessionActions";
import { fmtDur, fmtTime } from "../format";
import { CropPanel } from "./CropPanel";

interface Props {
  sessions: Session[];
  active: Session | null;
  viewing: Session | null;
  onView: (id: string | null) => void;
  canEdit: boolean;
  /** Readings in the live view, used to suggest the window for a past cook. */
  liveReadings: Reading[];
  seed: Seed;
  now: number;
  names: string[];
  colors: string[];
  unit: string;
}

type Mode = "new" | "end" | "rename" | "delete";

const fmtDate = (t: number) => new Date(t * 1000).toLocaleDateString([], { month: "short", day: "numeric" });
const pad = (n: number) => String(n).padStart(2, "0");
const toInput = (t: number) => {
  const d = new Date(t * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromInput = (s: string) => (s ? new Date(s).getTime() / 1000 : NaN);
const sameDay = (a: number, b: number) => new Date(a * 1000).toDateString() === new Date(b * 1000).toDateString();
const errorText = (e: unknown) =>
  (e as { code?: string }).code === "permission-denied"
    ? "Only the dashboard owner can change sessions."
    : "Couldn't save. Check your connection and try again.";

export function SessionBar({ sessions, active, viewing, onView, canEdit, liveReadings, seed, now, names, colors, unit }: Props) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [cropping, setCropping] = useState(false);
  useEffect(() => setCropping(false), [viewing?.id]);
  const past = sessions.filter((s) => s.endedAt != null);

  let meta: string;
  if (viewing) {
    const end = viewing.endedAt ?? now;
    meta = `${fmtDate(viewing.startedAt)} · ${fmtTime(viewing.startedAt)}–${fmtTime(end)} · ${fmtDur(end - viewing.startedAt)}`;
  } else if (active) {
    const day = sameDay(active.startedAt, now) ? "" : `${fmtDate(active.startedAt)} `;
    meta = `Started ${day}${fmtTime(active.startedAt)} · running ${fmtDur(now - active.startedAt)}`;
  } else {
    meta = canEdit ? "No session running. Start one to keep this cook." : "No session running · showing the last 24 hours";
  }

  return (
    <div className="session-bar" data-replay={!!viewing}>
      <label className="session-pick">
        <span className="sr-only">Session</span>
        <select value={viewing?.id ?? ""} onChange={(e) => onView(e.target.value || null)}>
          <option value="">{active ? `Live · ${active.name}` : "Live · last 24 hours"}</option>
          {past.length > 0 && (
            <optgroup label="Saved sessions">
              {past.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {fmtDate(s.startedAt)}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      <div className="session-meta">
        {viewing && <span className="replay-badge">Replay</span>}
        {meta}
      </div>
      <div className="session-actions">
        {viewing ? (
          <>
            {canEdit && (
              <>
                <button className="btn" onClick={() => setMode("rename")}>
                  Rename
                </button>
                <button className="btn" onClick={() => setCropping(true)} aria-pressed={cropping}>
                  Crop
                </button>
                <button className="btn" onClick={() => setMode("delete")}>
                  Delete
                </button>
              </>
            )}
            <button className="btn primary" onClick={() => onView(null)}>
              Back to live
            </button>
          </>
        ) : (
          canEdit && (
            <>
              {active && (
                <button className="btn" onClick={() => setMode("end")}>
                  End session
                </button>
              )}
              <button className="btn primary" onClick={() => setMode("new")}>
                New session
              </button>
            </>
          )
        )}
      </div>

      {cropping && viewing && (
        <CropPanel session={viewing} names={names} colors={colors} unit={unit} onClose={() => setCropping(false)} />
      )}

      <SessionDialog
        mode={mode}
        onClose={() => setMode(null)}
        active={active}
        target={viewing}
        liveReadings={liveReadings}
        seed={seed}
        onView={onView}
      />
    </div>
  );
}

interface DialogProps {
  mode: Mode | null;
  onClose: () => void;
  active: Session | null;
  target: Session | null;
  liveReadings: Reading[];
  seed: Seed;
  onView: (id: string | null) => void;
}

function SessionDialog({ mode, onClose, active, target, liveReadings, seed, onView }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<"now" | "past">("now");
  const [name, setName] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (mode) {
      const nowS = Date.now() / 1000;
      const run = lastRun(liveReadings);
      setKind("now");
      setError(null);
      setName(mode === "new" ? "Cook" : mode === "end" ? (active?.name ?? "") : (target?.name ?? ""));
      setStart(toInput(run?.start ?? nowS - 4 * 3600));
      setEnd(toInput(run?.end ?? nowS));
      if (!dialog.open) {
        dialog.showModal();
        dialog.focus();
      }
    } else if (dialog.open) dialog.close();
  }, [mode]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const trimmed = name.trim().slice(0, SESSION_NAME_MAX);
  const startT = fromInput(start);
  const endT = fromInput(end);
  const badWindow = kind === "past" && !(endT > startT);

  const submit = () => {
    const nowS = Math.round(Date.now() / 1000);
    if (mode === "delete" && target) return run(() => deleteSession(target.id).then(() => onView(null)));
    if (!trimmed) return setError("Give the session a name.");
    if (mode === "new" && kind === "now") return run(() => startSession(trimmed, nowS, active, seed).then(() => onView(null)));
    if (mode === "new" && kind === "past") {
      if (badWindow) return setError("The end has to be after the start.");
      return run(() => savePastCook(trimmed, Math.round(startT), Math.round(endT), seed).then((id) => onView(id)));
    }
    if (mode === "end" && active) return run(() => endSession(active.id, trimmed, nowS));
    if (mode === "rename" && target) return run(() => renameSession(target.id, trimmed));
  };

  const title = { new: "New session", end: "End session", rename: "Rename session", delete: "Delete session" }[mode ?? "new"];
  const action =
    mode === "delete"
      ? "Delete"
      : mode === "end"
        ? "End session"
        : mode === "rename"
          ? "Save"
          : kind === "past"
            ? "Save past cook"
            : "Start session";

  return (
    <dialog
      ref={ref}
      className="editor session-dialog"
      tabIndex={-1}
      aria-labelledby="session-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <h2 id="session-title">{title}</h2>

        {mode === "delete" ? (
          <p className="sub">
            Delete “{target?.name}”? It disappears from the session list for everyone and can't be undone. The readings
            themselves stay in the database.
          </p>
        ) : (
          <>
            {mode === "new" && (
              <div className="seg kind" role="group" aria-label="Session type">
                <button type="button" aria-pressed={kind === "now"} onClick={() => setKind("now")}>
                  Starting now
                </button>
                <button type="button" aria-pressed={kind === "past"} onClick={() => setKind("past")}>
                  Past cook
                </button>
              </div>
            )}
            <label className="field">
              <span>Name</span>
              <input value={name} maxLength={SESSION_NAME_MAX} onChange={(e) => setName(e.target.value)} />
            </label>
            {mode === "new" && kind === "past" && (
              <div className="when-fields">
                <label className="field">
                  <span>Started</span>
                  <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
                </label>
                <label className="field">
                  <span>Ended</span>
                  <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
                </label>
              </div>
            )}
            <p className="note">
              {mode === "new" && kind === "now" &&
                (active
                  ? `This ends “${active.name}” and saves it. Probe names, colors and placement carry over.`
                  : "Probe names, colors and placement carry over from the last cook.")}
              {mode === "new" && kind === "past" &&
                "Saves readings already recorded in this window. The times are filled in from the most recent stretch of readings."}
              {mode === "end" && "The session is saved and stays available to replay."}
            </p>
          </>
        )}

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={`btn ${mode === "delete" ? "danger" : "primary"}`} disabled={busy || badWindow}>
            {busy ? "Saving…" : action}
          </button>
        </div>
      </form>
    </dialog>
  );
}
