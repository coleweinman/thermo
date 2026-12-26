/** Top-down meat outlines, all drawn in the same 400×300 coordinate space so probe positions are portable. */
export const VIEW_W = 400;
export const VIEW_H = 300;

export interface MeatPart {
  d: string;
}

export interface Meat {
  key: string;
  label: string;
  /** Filled shapes; their union is the meat. Overlaps are fine. */
  parts: MeatPart[];
  /** Faint anatomy lines drawn on top to help with placement. */
  lines: string[];
  /** Region names shown while placing probes. */
  regions: { label: string; x: number; y: number }[];
}

// Mirror a path of plain x,y pairs (no arcs) across the horizontal center line.
const mirror = (d: string) =>
  d.replace(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g, (_, x, y) => `${x},${VIEW_H - Number(y)}`);

/** A rotated ellipse as a path; `flip` mirrors it across the horizontal center line. */
function ellipse(cx: number, cy: number, rx: number, ry: number, deg = 0, flip = false) {
  if (flip) {
    cy = VIEW_H - cy;
    deg = -deg;
  }
  const a = (deg * Math.PI) / 180;
  const dx = rx * Math.cos(a);
  const dy = rx * Math.sin(a);
  const p = (x: number, y: number) => `${x.toFixed(1)},${y.toFixed(1)}`;
  return `M${p(cx + dx, cy + dy)} A${rx} ${ry} ${deg} 0 1 ${p(cx - dx, cy - dy)} A${rx} ${ry} ${deg} 0 1 ${p(cx + dx, cy + dy)} Z`;
}

const drum = "M282,80 C312,80 342,98 362,114 C366,124 360,134 350,132 C330,130 306,122 280,114 Z";
const turkeyHalf = (flip: boolean) => [
  { d: ellipse(258, 88, 54, 36, 22, flip) }, // thigh
  { d: flip ? mirror(drum) : drum }, // drumstick
  { d: ellipse(368, 124, 15, 12, 30, flip) }, // knuckle
  { d: ellipse(108, 66, 50, 18, -20, flip) }, // wing, tucked along the side
];

export const MEATS: Meat[] = [
  {
    key: "turkey",
    label: "Turkey",
    parts: [
      { d: "M40,150 C40,92 92,52 170,50 C250,48 306,92 308,150 C306,208 250,252 170,250 C92,248 40,208 40,150 Z" },
      ...turkeyHalf(false),
      ...turkeyHalf(true),
    ],
    lines: ["M64,150 C120,146 220,146 290,150"],
    regions: [
      { label: "Breast", x: 150, y: 108 },
      { label: "Breast", x: 150, y: 192 },
      { label: "Thigh", x: 252, y: 84 },
      { label: "Thigh", x: 252, y: 216 },
      { label: "Drumstick", x: 330, y: 98 },
      { label: "Drumstick", x: 330, y: 202 },
      { label: "Wing", x: 104, y: 64 },
      { label: "Wing", x: 104, y: 236 },
    ],
  },
  {
    key: "brisket",
    label: "Brisket",
    parts: [
      {
        d: "M36,124 C36,94 64,82 104,80 L282,72 C336,70 364,92 366,128 C370,176 356,216 310,228 C246,242 122,236 70,226 C44,220 34,196 36,164 Z",
      },
    ],
    lines: ["M252,74 C240,130 244,186 262,234"],
    regions: [
      { label: "Flat", x: 140, y: 158 },
      { label: "Point", x: 310, y: 152 },
    ],
  },
  {
    key: "roast",
    label: "Roast",
    parts: [
      {
        d: "M60,150 C60,92 112,60 196,58 C282,56 344,94 344,152 C344,210 286,244 200,244 C114,244 60,208 60,150 Z",
      },
    ],
    lines: [],
    regions: [],
  },
];

export const meatFor = (key: string | undefined) => MEATS.find((m) => m.key === key) ?? MEATS[0];
