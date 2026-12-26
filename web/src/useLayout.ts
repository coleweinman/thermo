import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { DEVICE_ID, db } from "./firebase";
import { MEATS, VIEW_H, VIEW_W, meatFor } from "./meats";

/** One piece of meat on the smoker (e.g. "Turkey 1"); each probe sits in exactly one piece. */
export interface Piece {
  id: string;
  meat: string;
  name: string;
  /** 180 = turned around. Probe positions are stored in the meat's own (unturned) coordinates. */
  rotation: 0 | 180;
}

export type Positions = Record<string, { piece: string; x: number; y: number }>;

export interface Layout {
  pieces: Piece[];
  positions: Positions;
}

export const MAX_PIECES = 4;
export const PIECE_NAME_MAX = 30;
export const newPieceId = () => Math.random().toString(36).slice(2, 8);
export const defaultLayout = (): Layout => ({ pieces: [{ id: "a", meat: "turkey", name: "Turkey", rotation: 0 }], positions: {} });

export const layoutRef = () => doc(db, "devices", DEVICE_ID, "config", "layout");

const isMeat = (m: unknown): m is string => MEATS.some((x) => x.key === m);

/** Accepts the current shape and the older single-meat shape ({ meat, positions: { probe: { x, y } } }). */
export function sanitizeLayout(raw: { meat?: unknown; pieces?: unknown; positions?: unknown } | undefined): Layout {
  const pieces: Piece[] = [];
  if (Array.isArray(raw?.pieces)) {
    for (const p of raw.pieces as { id?: unknown; meat?: unknown; name?: unknown; rotation?: unknown }[]) {
      if (pieces.length >= MAX_PIECES || !p || typeof p.id !== "string" || !p.id || !isMeat(p.meat)) continue;
      const name = typeof p.name === "string" && p.name.trim() ? p.name.trim().slice(0, PIECE_NAME_MAX) : meatFor(p.meat).label;
      pieces.push({ id: p.id.slice(0, 20), meat: p.meat, name, rotation: p.rotation === 180 ? 180 : 0 });
    }
  }
  const legacy = pieces.length === 0;
  if (legacy) {
    const meat = isMeat(raw?.meat) ? raw.meat : MEATS[0].key;
    pieces.push({ id: "a", meat, name: meatFor(meat).label, rotation: 0 });
  }
  const ids = new Set(pieces.map((p) => p.id));
  const positions: Positions = {};
  if (raw?.positions && typeof raw.positions === "object") {
    for (const [name, p] of Object.entries(raw.positions as Record<string, { piece?: unknown; x?: unknown; y?: unknown }>)) {
      const { piece, x, y } = p ?? {};
      const pieceId = typeof piece === "string" && ids.has(piece) ? piece : legacy ? pieces[0].id : null;
      if (pieceId && typeof x === "number" && typeof y === "number" && x >= 0 && x <= VIEW_W && y >= 0 && y <= VIEW_H)
        positions[name] = { piece: pieceId, x, y };
    }
  }
  return { pieces, positions };
}

export function useLayout() {
  const [layout, setLayout] = useState<Layout>(defaultLayout);
  const [loaded, setLoaded] = useState(false);
  useEffect(
    () =>
      onSnapshot(
        layoutRef(),
        (snap) => {
          setLayout(sanitizeLayout(snap.data()));
          setLoaded(true);
        },
        () => setLoaded(true),
      ),
    [],
  );
  return { layout, loaded };
}
