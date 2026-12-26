import type { Reading } from "./types";

const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

function cell(v: string | number | null | undefined) {
  if (v == null) return "";
  if (typeof v === "number") return String(v);
  // Keep spreadsheets from treating a probe name like "=SUM(...)" as a formula.
  const s = /^[=+\-@]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function readingsCsv(readings: Reading[], names: string[], labels: string[], unit: string) {
  const header = ["Time", "Unix time"];
  labels.forEach((l) => header.push(`${l} temp (°${unit})`, `${l} ambient (°${unit})`, `${l} target (°${unit})`));
  const rows = readings.map((r) => {
    const row: (string | number | null | undefined)[] = [stamp(new Date(r.t * 1000)), Math.round(r.t)];
    for (const n of names) {
      const p = r.probes.find((q) => q.name === n);
      row.push(p?.temp, p?.ambient, p?.target);
    }
    return row.map(cell).join(",");
  });
  return [header.map(cell).join(","), ...rows].join("\r\n");
}

export function downloadCsv(csv: string, firstT: number, sessionName?: string) {
  const d = new Date(firstT * 1000);
  const slug =
    sessionName
      ?.toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "cook";
  const name = `${slug}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.csv`;
  // The byte-order mark makes Excel read the file as UTF-8, so "°" survives.
  const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
