import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { DEVICE_ID, db } from "./firebase";
import { LABEL_MAX, isValidColor } from "./format";
import type { ProbeSettings } from "./types";

export const settingsRef = () => doc(db, "devices", DEVICE_ID, "config", "probes");

export function sanitizeProbes(raw: unknown): ProbeSettings {
  const out: ProbeSettings = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [name, v] of Object.entries(raw as Record<string, { label?: unknown; color?: unknown }>)) {
    if (!v || typeof v !== "object") continue;
    out[name] = {
      label: typeof v.label === "string" ? v.label.trim().slice(0, LABEL_MAX) || undefined : undefined,
      color: isValidColor(v.color) ? v.color : undefined,
    };
  }
  return out;
}

export function useProbeSettings() {
  const [settings, setSettings] = useState<ProbeSettings>({});
  useEffect(
    () =>
      onSnapshot(
        settingsRef(),
        (snap) => setSettings(sanitizeProbes(snap.data()?.probes)),
        () => setSettings({}),
      ),
    [],
  );
  return settings;
}
