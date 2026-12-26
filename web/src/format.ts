import type { ProbeSettings } from "./types";

/** The validated categorical palette; each key has light and dark steps as --c-<key> in styles.css. */
export const PALETTE = [
  { key: "blue", label: "Blue" },
  { key: "orange", label: "Orange" },
  { key: "aqua", label: "Aqua" },
  { key: "yellow", label: "Yellow" },
  { key: "magenta", label: "Magenta" },
  { key: "green", label: "Green" },
  { key: "violet", label: "Violet" },
  { key: "red", label: "Red" },
] as const;

export const LABEL_MAX = 24;
const PRESETS = new Set<string>(PALETTE.map((p) => p.key));
const HEX = /^#[0-9a-f]{6}$/i;

export const isPreset = (c: string) => PRESETS.has(c);
export const isValidColor = (c: unknown): c is string => typeof c === "string" && (PRESETS.has(c) || HEX.test(c));
export const cssColor = (c: string) => (isPreset(c) ? `var(--c-${c})` : c);
export const defaultColor = (i: number) => PALETTE[i % PALETTE.length].key;
export const defaultLabel = (name: string) => name.replace(/^probe(\d+)$/i, "Probe $1");

export function lookFor(settings: ProbeSettings, name: string, index: number) {
  const s = settings[name];
  return { label: s?.label || defaultLabel(name), color: cssColor(s?.color || defaultColor(index)) };
}

export const fmtTemp = (v: number | null | undefined) => (v == null ? "–" : v.toFixed(1));
export const fmtTime = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const fmtTimeSec = (t: number) =>
  new Date(t * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });

export function fmtDur(sec: number | null | undefined) {
  if (sec == null || sec < 0) return "–";
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}
