import { useEffect, useState } from "react";
import { collection, doc, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { DEVICE_ID, db } from "./firebase";
import { sanitizeLayout, type Layout } from "./useLayout";
import { sanitizeProbes } from "./useProbeSettings";
import type { ProbeSettings } from "./types";

export const SESSION_NAME_MAX = 60;

/** One cook: a named time window over the readings, with its own probe names, colors and placement. */
export interface Session {
  id: string;
  name: string;
  startedAt: number;
  endedAt: number | null;
  probes: ProbeSettings | null;
  layout: Layout | null;
}

export const sessionsCol = () => collection(db, "devices", DEVICE_ID, "sessions");
export const sessionRef = (id: string) => doc(db, "devices", DEVICE_ID, "sessions", id);

export function useSessions() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(
    () =>
      onSnapshot(
        query(sessionsCol(), orderBy("startedAt", "desc"), limit(200)),
        (snap) => {
          setSessions(
            snap.docs
              .map((d) => {
                const v = d.data();
                if (typeof v.startedAt !== "number") return null;
                return {
                  id: d.id,
                  name: typeof v.name === "string" && v.name.trim() ? v.name.slice(0, SESSION_NAME_MAX) : "Untitled cook",
                  startedAt: v.startedAt,
                  endedAt: typeof v.endedAt === "number" ? v.endedAt : null,
                  probes: v.probes ? sanitizeProbes(v.probes) : null,
                  layout: v.layout ? sanitizeLayout(v.layout) : null,
                } satisfies Session;
              })
              .filter((s): s is Session => s !== null),
          );
          setLoaded(true);
        },
        () => setLoaded(true),
      ),
    [],
  );
  return { sessions, active: sessions.find((s) => s.endedAt == null) ?? null, loaded };
}
