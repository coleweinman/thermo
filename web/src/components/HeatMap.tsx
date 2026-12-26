import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Reading } from "../types";
import { MEATS, VIEW_H, VIEW_W, meatFor } from "../meats";
import { buildMask, contour, geodesic, interpolate, isInside, parseHex, renderImage, sample, type Rgb } from "../heat";
import { MAX_PIECES, PIECE_NAME_MAX, newPieceId, type Layout, type Piece } from "../useLayout";
import { readingAt } from "../useReadings";
import { fmtDur, fmtTemp, fmtTime } from "../format";

interface Props {
  readings: Reading[];
  names: string[];
  labels: string[];
  colors: string[];
  unit: string;
  canEdit: boolean;
  layout: Layout;
  layoutLoaded: boolean;
  onSaveLayout: (layout: Layout) => Promise<void>;
  /** Changes whenever the dashboard switches sessions, to reset playback. */
  contextKey: string;
  /** Reports the time being shown (null = the latest reading) so the rest of the page can follow along. */
  onTimeChange?: (t: number | null) => void;
}

type ScaleMode = "cook" | "now";
const RAMP_STEPS = 5;

function loadScale(): ScaleMode {
  try {
    return localStorage.getItem("heat-scale") === "now" ? "now" : "cook";
  } catch {
    return "cook";
  }
}

/** The heat ramp lives in CSS so light and dark mode each get their own steps; re-read it when the theme flips. */
function useRamp(): Rgb[] {
  const read = () => {
    const css = getComputedStyle(document.documentElement);
    return Array.from({ length: RAMP_STEPS }, (_, k) => parseHex(css.getPropertyValue(`--heat-${k}`) || "#888888"));
  };
  const [ramp, setRamp] = useState(read);
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const update = () => setRamp(read());
    mq.addEventListener("change", update);
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      mq.removeEventListener("change", update);
      mo.disconnect();
    };
  }, []);
  return ramp;
}

const pct = (x: number, y: number) => ({ left: `${(x / VIEW_W) * 100}%`, top: `${(y / VIEW_H) * 100}%` });
const tempOf = (r: Reading | undefined, n: string) => r?.probes.find((p) => p.name === n)?.temp ?? null;
const targetOf = (r: Reading | undefined, n: string) => r?.probes.find((p) => p.name === n)?.target ?? null;

const SPEEDS = [
  { label: "1 min/s", value: 60 },
  { label: "5 min/s", value: 300 },
  { label: "15 min/s", value: 900 },
  { label: "30 min/s", value: 1800 },
];

export function HeatMap({ readings, names, labels, colors, unit, canEdit, layout, layoutLoaded: loaded, onSaveLayout, contextKey, onTimeChange }: Props) {
  const ramp = useRamp();

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Layout>(layout);
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [scrubT, setScrubT] = useState<number | null>(null);
  const [scale, setScale] = useState<ScaleMode>(loadScale);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(300);

  const active = editing ? draft : layout;
  const pieceIds = new Set(active.pieces.map((p) => p.id));
  const positioned = names.filter((n) => active.positions[n] && pieceIds.has(active.positions[n].piece));
  const positionedKey = positioned.join("|");

  const reading = readingAt(readings, editing ? null : scrubT);

  // One color scale across every piece, so they compare directly.
  const cookRange = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const r of readings)
      for (const p of r.probes) {
        if (!positioned.includes(p.name)) continue;
        if (p.temp != null) {
          lo = Math.min(lo, p.temp);
          hi = Math.max(hi, p.temp);
        }
        if (p.target != null) hi = Math.max(hi, p.target);
      }
    return { lo, hi };
    // positionedKey stands in for `positioned`.
  }, [readings, positionedKey]);

  const nowValues = positioned.map((n) => tempOf(reading, n)).filter((v): v is number => v != null);
  let lo: number;
  let hi: number;
  if (scale === "cook" && Number.isFinite(cookRange.lo)) {
    lo = Math.floor(cookRange.lo / 10) * 10;
    hi = Math.ceil(cookRange.hi / 10) * 10;
  } else {
    lo = Math.min(...nowValues);
    hi = Math.max(...nowValues);
    if (hi - lo < 10) {
      const mid = (hi + lo) / 2;
      lo = mid - 5;
      hi = mid + 5;
    }
    lo = Math.floor(lo);
    hi = Math.ceil(hi);
  }
  const targets = [...new Set(positioned.map((n) => targetOf(reading, n)).filter((t): t is number => t != null))].sort((a, b) => a - b);

  const t0 = readings[0]?.t ?? 0;
  const t1 = readings[readings.length - 1]?.t ?? 0;

  // Switching sessions starts over at the end of the new one.
  useEffect(() => {
    setScrubT(null);
    setPlaying(false);
    setEditing(false);
  }, [contextKey]);

  // Playback: advance the scrub time in real time, `speed` seconds of cook per second.
  const scrubRef = useRef(scrubT);
  scrubRef.current = scrubT;
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const id = setInterval(() => {
      const nowMs = performance.now();
      const next = (scrubRef.current ?? t0) + ((nowMs - last) / 1000) * speed;
      last = nowMs;
      if (next >= t1) {
        setScrubT(null);
        setPlaying(false);
      } else setScrubT(next);
    }, 100);
    return () => clearInterval(id);
  }, [playing, speed, t0, t1]);

  useEffect(() => {
    onTimeChange?.(editing ? null : scrubT);
  }, [scrubT, editing, onTimeChange]);

  const togglePlay = () => {
    if (playing) return setPlaying(false);
    if (scrubT == null) setScrubT(t0); // at the end: replay from the start
    setPlaying(true);
  };

  const place = (name: string, piece: string, x: number, y: number, advance: boolean) => {
    setDraft((d) => ({ ...d, positions: { ...d.positions, [name]: { piece, x: +x.toFixed(1), y: +y.toFixed(1) } } }));
    if (advance) setSelected(names.find((n) => n !== name && !draft.positions[n]) ?? null);
  };

  const unplace = (name: string) =>
    setDraft((d) => {
      const positions = { ...d.positions };
      delete positions[name];
      return { ...d, positions };
    });

  const setPiece = (id: string, patch: Partial<Piece>) =>
    setDraft((d) => ({ ...d, pieces: d.pieces.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));

  const addPiece = () =>
    setDraft((d) => {
      const meat = d.pieces[d.pieces.length - 1]?.meat ?? MEATS[0].key;
      const label = meatFor(meat).label;
      const same = d.pieces.filter((p) => p.meat === meat);
      // "Turkey" becomes "Turkey 1" once a second turkey joins it.
      const pieces = d.pieces.map((p) => (same.length === 1 && p === same[0] && p.name === label ? { ...p, name: `${label} 1` } : p));
      return { ...d, pieces: [...pieces, { id: newPieceId(), meat, name: `${label} ${same.length + 1}`, rotation: 0 }] };
    });

  const removePiece = (id: string) =>
    setDraft((d) => ({
      pieces: d.pieces.filter((p) => p.id !== id),
      positions: Object.fromEntries(Object.entries(d.positions).filter(([, pos]) => pos.piece !== id)),
    }));

  const startEditing = () => {
    setDraft(layout);
    setSelected(names.find((n) => !layout.positions[n]) ?? null);
    setSaveError(null);
    setPlaying(false);
    setEditing(true);
  };

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    const masks = new Map(draft.pieces.map((p) => [p.id, buildMask(meatFor(p.meat))]));
    const positions = Object.fromEntries(
      Object.entries(draft.positions).filter(([, pos]) => {
        const mask = masks.get(pos.piece);
        return mask && isInside(mask, pos.x, pos.y);
      }),
    );
    const pieces = draft.pieces.map((p) => ({ ...p, name: p.name.trim().slice(0, PIECE_NAME_MAX) || meatFor(p.meat).label }));
    try {
      await onSaveLayout({ pieces, positions });
      setEditing(false);
    } catch (e) {
      const denied = (e as { code?: string }).code === "permission-denied";
      setSaveError(denied ? "Only the dashboard owner can place probes." : "Couldn't save. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  const chooseScale = (s: ScaleMode) => {
    setScale(s);
    try {
      localStorage.setItem("heat-scale", s);
    } catch {
      /* storage unavailable */
    }
  };

  const span = hi - lo || 1;
  const hasHeat = nowValues.length > 0;
  const nothingPlaced = loaded && !editing && positioned.length === 0;
  const pieceName = (id: string) => active.pieces.find((p) => p.id === id)?.name ?? "";

  return (
    <section className="panel heat">
      <div className="panel-head">
        <div>
          <h2>Heat map</h2>
          <p className="sub">
            {editing
              ? "Place each probe where it sits in the meat"
              : reading
                ? `Estimated from probe positions · ${fmtTime(reading.t)}`
                : "Estimated from probe positions"}
          </p>
        </div>
        {canEdit && !editing && names.length > 0 && (
          <button className="btn" onClick={startEditing}>
            Place probes
          </button>
        )}
      </div>

      <div className="heat-body">
        <div className="heat-main">
          <div className="stages" data-count={active.pieces.length}>
            {active.pieces.map((piece) => (
              <div key={piece.id} className="piece">
                {active.pieces.length > 1 && <div className="piece-name">{piece.name || meatFor(piece.meat).label}</div>}
                <MeatStage
                  piece={piece}
                  probes={names
                    .map((n, i) => ({ name: n, i, pos: active.positions[n] }))
                    .filter((e) => e.pos?.piece === piece.id)
                    .map((e) => ({ name: e.name, i: e.i, x: e.pos.x, y: e.pos.y }))}
                  reading={reading}
                  labels={labels}
                  colors={colors}
                  unit={unit}
                  lo={lo}
                  hi={hi}
                  ramp={ramp}
                  editing={editing}
                  selected={selected}
                  onSelect={setSelected}
                  onPlace={place}
                />
              </div>
            ))}
          </div>

          {nothingPlaced && (
            <div className="stage-note">
              {canEdit ? "Choose Place probes to show where each probe is." : "The probe positions haven't been set yet."}
            </div>
          )}

          {!editing && readings.length > 1 && positioned.length > 0 && (
            <div className="scrub">
              <button className="btn play" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>
                {playing ? (
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                    <rect x="2" y="1" width="3" height="10" rx="1" />
                    <rect x="7" y="1" width="3" height="10" rx="1" />
                  </svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                    <path d="M3 1.5v9a.5.5 0 0 0 .77.42l7-4.5a.5.5 0 0 0 0-.84l-7-4.5A.5.5 0 0 0 3 1.5Z" />
                  </svg>
                )}
              </button>
              <input
                type="range"
                aria-label="Time"
                min={Math.floor(t0)}
                max={Math.ceil(t1)}
                step={1}
                value={Math.round(scrubT ?? t1)}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setPlaying(false);
                  setScrubT(v >= t1 - 1 ? null : v);
                }}
              />
              <span className="when">
                {fmtTime(reading!.t)}
                <small>{fmtDur(reading!.t - t0)} in</small>
              </span>
              <select className="speed" aria-label="Playback speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                {SPEEDS.map((sp) => (
                  <option key={sp.value} value={sp.value}>
                    {sp.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <aside className="heat-side">
          {editing ? (
            <>
              <div className="side-group">
                <div className="side-label">Meat on the smoker</div>
                <div className="pieces">
                  {draft.pieces.map((p) => (
                    <div key={p.id} className="piece-row">
                      <input
                        aria-label="Piece name"
                        value={p.name}
                        maxLength={PIECE_NAME_MAX}
                        onChange={(e) => setPiece(p.id, { name: e.target.value })}
                      />
                      <select aria-label={`${p.name} type`} value={p.meat} onChange={(e) => setPiece(p.id, { meat: e.target.value })}>
                        {MEATS.map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                      <button
                        className="chip-remove turn"
                        aria-label={`Turn ${p.name} around`}
                        title="Turn around"
                        aria-pressed={p.rotation === 180}
                        onClick={() => setPiece(p.id, { rotation: p.rotation === 180 ? 0 : 180 })}
                      >
                        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                          <path d="M3 5h9l-2.5-2.5M13 11H4l2.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                      <button
                        className="chip-remove"
                        aria-label={`Remove ${p.name}`}
                        disabled={draft.pieces.length === 1}
                        onClick={() => removePiece(p.id)}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                {draft.pieces.length < MAX_PIECES && (
                  <button className="btn add-piece" onClick={addPiece}>
                    + Add another piece
                  </button>
                )}
              </div>
              <div className="side-group">
                <div className="side-label">Probes</div>
                <p className="hint">Pick a probe, then tap where it is in the meat. Drag a placed probe to move it.</p>
                <div className="chips">
                  {names.map((n, i) => {
                    const pos = draft.positions[n];
                    return (
                      <div key={n} className="chip" data-selected={selected === n}>
                        <button className="chip-main" onClick={() => setSelected(n)} aria-pressed={selected === n}>
                          <span className="swatch" style={{ background: colors[i] }} />
                          <span className="chip-name">{labels[i]}</span>
                          <span className="chip-state">
                            {pos ? (draft.pieces.length > 1 ? pieceName(pos.piece) : "Placed") : selected === n ? "Tap the meat" : "Not placed"}
                          </span>
                        </button>
                        {pos && (
                          <button className="chip-remove" aria-label={`Remove ${labels[i]}`} onClick={() => unplace(n)}>
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              {saveError && (
                <p className="error" role="alert">
                  {saveError}
                </p>
              )}
              <div className="side-actions">
                <button className="btn" onClick={() => setEditing(false)}>
                  Cancel
                </button>
                <button className="btn primary" onClick={save} disabled={saving}>
                  {saving ? "Saving…" : "Save"}
                </button>
              </div>
            </>
          ) : (
            <>
              {hasHeat && (
                <div className="side-group">
                  <div className="side-label">Temperature, °{unit}</div>
                  <div className="colorbar" aria-hidden="true">
                    <div className="bar" />
                    {targets.map((t) =>
                      t >= lo && t <= hi ? <span key={t} className="tick" style={{ left: `${((t - lo) / span) * 100}%` }} /> : null,
                    )}
                  </div>
                  <div className="colorbar-labels">
                    <span>{lo}°</span>
                    <span>{hi}°</span>
                  </div>
                  {targets.length > 0 && (
                    <div className="isotherm-key">
                      <svg width="24" height="8" aria-hidden="true">
                        <line x1="0" y1="4" x2="24" y2="4" />
                      </svg>
                      Target {targets.map((t) => `${t.toFixed(0)}°`).join(", ")}
                    </div>
                  )}
                </div>
              )}
              <div className="side-group">
                <div className="side-label">Color scale</div>
                <div className="seg">
                  <button aria-pressed={scale === "cook"} onClick={() => chooseScale("cook")}>
                    Whole cook
                  </button>
                  <button aria-pressed={scale === "now"} onClick={() => chooseScale("now")}>
                    Right now
                  </button>
                </div>
              </div>
              <p className="hint">
                Between probes the color is an estimate: each spot leans toward the probes closest to it, measured
                through the meat. Each piece only uses its own probes. Faded areas are far from every probe. Hover or tap
                the meat for a reading.
              </p>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}

interface StageProbe {
  name: string;
  i: number;
  x: number;
  y: number;
}

interface StageProps {
  piece: Piece;
  probes: StageProbe[];
  reading: Reading | undefined;
  labels: string[];
  colors: string[];
  unit: string;
  lo: number;
  hi: number;
  ramp: Rgb[];
  editing: boolean;
  selected: string | null;
  onSelect: (name: string) => void;
  onPlace: (name: string, piece: string, x: number, y: number, advance: boolean) => void;
}

/** One piece of meat: its outline, its own heat estimate, and its probes. */
function MeatStage({ piece, probes, reading, labels, colors, unit, lo, hi, ramp, editing, selected, onSelect, onPlace }: StageProps) {
  const clipId = useId().replace(/:/g, "");
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  const meat = meatFor(piece.meat);
  const mask = useMemo(() => buildMask(meat), [meat]);
  // Turning a piece around is a 180° rotation of the drawing; it's its own inverse, so T maps both ways
  // between the meat's coordinates and the screen.
  const turned = piece.rotation === 180;
  const T = (x: number, y: number) => (turned ? { x: VIEW_W - x, y: VIEW_H - y } : { x, y });
  const at = (x: number, y: number) => {
    const p = T(x, y);
    return pct(p.x, p.y);
  };
  const inside = probes.filter((p) => isInside(mask, p.x, p.y));
  const posKey = inside.map((p) => `${p.name}:${p.x},${p.y}`).join("|");
  const dists = useMemo(
    () => inside.map((p) => geodesic(mask, p.x, p.y)),
    // posKey captures every position that matters.
    [mask, posKey],
  );

  const values = inside.map((p, k) => ({ k, v: tempOf(reading, p.name) })).filter((e): e is { k: number; v: number } => e.v != null);
  const valuesKey = values.map((e) => `${e.k}:${e.v}`).join("|");
  const field = useMemo(
    () => (values.length ? interpolate(mask, values.map((e) => dists[e.k]), values.map((e) => e.v)) : null),
    [mask, dists, valuesKey],
  );
  const image = useMemo(() => (field ? renderImage(field, lo, hi, ramp) : null), [field, lo, hi, ramp]);
  const targets = [...new Set(inside.map((p) => targetOf(reading, p.name)).filter((t): t is number => t != null))];
  const contours = useMemo(
    () => (field ? targets.map((t) => ({ t, d: contour(field, t) })).filter((c) => c.d) : []),
    [field, targets.join(",")],
  );

  // Tap elsewhere to dismiss a touch readout.
  useEffect(() => {
    if (!hover) return;
    const dismiss = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setHover(null);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [hover]);

  useEffect(() => {
    if (editing) setHover(null);
  }, [editing]);

  const toView = (e: React.PointerEvent) => {
    const rect = ref.current!.getBoundingClientRect();
    return T(((e.clientX - rect.left) / rect.width) * VIEW_W, ((e.clientY - rect.top) / rect.height) * VIEW_H);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const pt = toView(e);
    if (!editing) return setHover(pt);
    const probe = (e.target as HTMLElement).closest<HTMLElement>("[data-probe]")?.dataset.probe;
    if (probe) {
      setDragging(probe);
      onSelect(probe);
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (selected && isInside(mask, pt.x, pt.y)) onPlace(selected, piece.id, pt.x, pt.y, true);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const pt = toView(e);
    if (dragging) {
      if (isInside(mask, pt.x, pt.y)) onPlace(dragging, piece.id, pt.x, pt.y, false);
    } else if (!editing && (e.pointerType === "mouse" || e.buttons)) setHover(pt);
  };

  const hoverTemp = hover && field ? sample(field, mask, hover.x, hover.y) : NaN;

  return (
    <div
      ref={ref}
      className="meat-stage"
      data-editing={editing}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => setDragging(null)}
      onPointerCancel={() => setDragging(null)}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") setHover(null);
      }}
    >
      <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} role="img" aria-label={`${piece.name} heat map`}>
        <defs>
          <clipPath id={clipId}>
            {meat.parts.map((p, i) => (
              <path key={i} d={p.d} />
            ))}
          </clipPath>
          {/* Hides the inner half of every part's stroke, leaving only the outer silhouette. */}
          <mask id={`${clipId}-out`}>
            <rect width={VIEW_W} height={VIEW_H} fill="white" />
            {meat.parts.map((p, i) => (
              <path key={i} d={p.d} fill="black" />
            ))}
          </mask>
        </defs>
        <g transform={turned ? `rotate(180 ${VIEW_W / 2} ${VIEW_H / 2})` : undefined}>
        {meat.parts.map((p, i) => (
          <path key={i} d={p.d} className="meat-fill" />
        ))}
        {image && !editing && (
          <g clipPath={`url(#${clipId})`}>
            <image href={image} width={VIEW_W} height={VIEW_H} preserveAspectRatio="none" />
            {contours.map((c) => (
              <path key={c.t} d={c.d} className="isotherm" />
            ))}
          </g>
        )}
        <g mask={`url(#${clipId}-out)`}>
          {meat.parts.map((p, i) => (
            <path key={i} d={p.d} className="meat-edge" />
          ))}
        </g>
        {meat.lines.map((d, i) => (
          <path key={i} d={d} className="meat-line" />
        ))}
        </g>
      </svg>

      {(editing || !image) &&
        meat.regions.map((r, i) => (
          <span key={i} className="region" style={at(r.x, r.y)}>
            {r.label}
          </span>
        ))}

      {inside.map((p) => (
        <div
          key={p.name}
          className="marker"
          data-probe={editing ? p.name : undefined}
          data-selected={editing && selected === p.name}
          data-flip={T(p.x, p.y).x > VIEW_W * 0.7}
          style={at(p.x, p.y)}
        >
          <span className="dot" style={{ background: colors[p.i] }} />
          <span className="tag">
            <span className="nm">{labels[p.i]}</span> <b>{fmtTemp(tempOf(reading, p.name))}°</b>
          </span>
        </div>
      ))}

      {hover && Number.isFinite(hoverTemp) && (
        <div className="probe-readout" style={at(hover.x, hover.y)} data-flip={T(hover.x, hover.y).x > VIEW_W * 0.6}>
          <span className="cross" />
          <span className="tag">
            ≈ {fmtTemp(hoverTemp)}°{unit}
          </span>
        </div>
      )}
    </div>
  );
}
