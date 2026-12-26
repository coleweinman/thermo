export interface Probe {
  name: string;
  state: string | null;
  battery: number | null;
  temp: number | null;
  ambient: number | null;
  target: number | null;
  elapsedSec: number | null;
  remainingSec: number | null;
}

export interface Reading {
  t: number;
  battery: number | null;
  probes: Probe[];
}

export type BridgeStatus = "searching" | "connecting" | "waiting" | "live" | "starting";

export interface DeviceDoc {
  unit?: string;
  status?: BridgeStatus;
  statusAt?: number;
}

export type ProbeKey = "temp" | "ambient";

/** Owner-chosen display settings for one probe; color is a palette key or a #rrggbb hex. */
export interface ProbeLook {
  label?: string;
  color?: string;
}

export type ProbeSettings = Record<string, ProbeLook>;
