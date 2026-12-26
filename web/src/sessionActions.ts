import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";
import { db } from "./firebase";
import { sessionRef, sessionsCol, type Session } from "./useSessions";
import type { Layout } from "./useLayout";
import type { ProbeSettings, Reading } from "./types";

export interface Seed {
  probes: ProbeSettings;
  layout: Layout;
}

/** Ends the running session (if any) and starts a new one that inherits the current names, colors and placement. */
export async function startSession(name: string, now: number, active: Session | null, seed: Seed) {
  const batch = writeBatch(db);
  if (active) batch.update(sessionRef(active.id), { endedAt: now, updatedAt: serverTimestamp() });
  const ref = doc(sessionsCol());
  batch.set(ref, { name, startedAt: now, endedAt: null, ...seed, updatedAt: serverTimestamp() });
  await batch.commit();
  return ref.id;
}

/** Saves an earlier stretch of readings as a finished session. */
export async function savePastCook(name: string, startedAt: number, endedAt: number, seed: Seed) {
  const ref = doc(sessionsCol());
  await setDoc(ref, { name, startedAt, endedAt, ...seed, updatedAt: serverTimestamp() });
  return ref.id;
}

export const endSession = (id: string, name: string, now: number) =>
  updateDoc(sessionRef(id), { name, endedAt: now, updatedAt: serverTimestamp() });

export const renameSession = (id: string, name: string) => updateDoc(sessionRef(id), { name, updatedAt: serverTimestamp() });

export const cropSession = (id: string, startedAt: number, endedAt: number) =>
  updateDoc(sessionRef(id), { startedAt, endedAt, updatedAt: serverTimestamp() });

export const deleteSession = (id: string) => deleteDoc(sessionRef(id));

/** The most recent unbroken stretch of readings (a gap of 30+ minutes splits stretches). */
export function lastRun(readings: Reading[]) {
  if (!readings.length) return null;
  let start = readings.length - 1;
  while (start > 0 && readings[start].t - readings[start - 1].t < 1800) start--;
  return { start: readings[start].t, end: readings[readings.length - 1].t };
}
