/**
 * The chat layout's colors, all from one background color. Text is held at
 * 4.5:1 and status marks at 3:1 on every surface they sit on, by moving them
 * toward black or white; a hue keeps its meaning on any background.
 */
export type Rgb = [number, number, number];
export type ChatTheme = { light: boolean; tokens: Record<string, string> };

export const BACKGROUND_DEFAULT = "#141517";
/** The picker's swatches: the default, near black, green, plum, navy, cream. */
export const BACKGROUND_SWATCHES = [BACKGROUND_DEFAULT, "#0a0a0b", "#12241d", "#241a30", "#152038", "#efe6d8"] as const;

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
// Past 4.5 and 3: painted channels round to 8 bits, which costs a few hundredths.
const TEXT = 4.55;
const MARK = 3.05;

const HUES = {
  dark: { wait: "#e0a13a", ok: "#4cb782", bad: "#e5635b", local: "#6e9bf0" },
  light: { wait: "#9a6200", ok: "#1d7a4c", bad: "#c0392f", local: "#2f62c9" },
};
/** The palette the design was drawn in, kept to the letter for the default color. */
const DRAWN: Record<string, string> = {
  canvas: BACKGROUND_DEFAULT,
  side: "#1a1b1e",
  raised: "#212327",
  selected: "#2b2d32",
  line: "#2c2e33",
  text: "#ececee",
  muted: "#a0a3aa",
  faint: "#8b8e96",
  wait: "#e0a13a",
  ok: "#4cb782",
  bad: "#e5635b",
  local: "#6e9bf0",
};

/** `#rrggbb` in lower case, from what someone typed or pasted; null when it is not a color. */
export function parseHex(value: string): string | null {
  const raw = value.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(raw)) return `#${[...raw].map((c) => c + c).join("")}`;
  return /^[0-9a-f]{6}$/.test(raw) ? `#${raw}` : null;
}

export function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex(rgb: Rgb): string {
  return `#${rgb.map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("")}`;
}
/** Hue 0 to 360, saturation and brightness 0 to 1. */
export type Hsv = [number, number, number];
export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255);
  const high = Math.max(r, g, b);
  const span = high - Math.min(r, g, b);
  const hue = !span ? 0 : high === r ? ((g - b) / span) % 6 : high === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return [(hue * 60 + 360) % 360, high ? span / high : 0, high];
}
export function hsvToHex([hue, saturation, brightness]: Hsv): string {
  const part = (n: number) => {
    const k = (n + hue / 60) % 6;
    return 255 * (brightness - brightness * saturation * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return rgbToHex([part(5), part(3), part(1)]);
}
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** `share` percent of `a` over `b`. */
export function mix(a: Rgb, b: Rgb, share: number): Rgb {
  return a.map((c, i) => c + ((b[i] - c) * (100 - share)) / 100) as Rgb;
}

/** `color`, moved toward the text color just far enough to read on every surface. */
export function readableOn(color: Rgb, surfaces: readonly Rgb[], toward: Rgb, minimum: number): Rgb {
  const clears = (c: Rgb) => surfaces.every((s) => contrast(hexToRgb(rgbToHex(c)), s) >= minimum);
  if (clears(color)) return color;
  let low = 0;
  let high = 100;
  for (let i = 0; i < 12; i++) {
    const middle = (low + high) / 2;
    if (clears(mix(toward, color, middle))) high = middle;
    else low = middle;
  }
  return mix(toward, color, high);
}

/** Light when black reads better on the color than white. */
export function isLightBackground(hex: string): boolean {
  const bg = hexToRgb(hex);
  return contrast(BLACK, bg) >= contrast(WHITE, bg);
}

export function chatTheme(hex: string): ChatTheme {
  if (hex === BACKGROUND_DEFAULT) return { light: false, tokens: DRAWN };
  const bg = hexToRgb(hex);
  const light = isLightBackground(hex);
  const ink = light ? BLACK : WHITE;
  const build = (tint: Rgb) => ({ side: mix(tint, bg, 3), raised: mix(tint, bg, 6), selected: mix(tint, bg, 11) });
  const toward = build(ink);
  // On a mid tone, surfaces nearer the text can leave no legible text, so tint away.
  const made = Object.values(toward).every((s) => contrast(ink, s) >= TEXT) ? toward : build(light ? WHITE : BLACK);
  const surfaces = [bg, ...Object.values(made)].map((s) => hexToRgb(rgbToHex(s)));
  const read = (c: Rgb, minimum: number) => rgbToHex(readableOn(c, surfaces, ink, minimum));
  const hues = Object.entries(light ? HUES.light : HUES.dark).map(([name, hue]) => [name, read(hexToRgb(hue), name === "bad" || name === "wait" ? TEXT : MARK)]);
  return {
    light,
    tokens: {
      canvas: hex,
      side: rgbToHex(made.side),
      raised: rgbToHex(made.raised),
      selected: rgbToHex(made.selected),
      line: rgbToHex(mix(ink, bg, 14)),
      text: read(mix(ink, bg, 91), TEXT),
      muted: read(mix(ink, bg, 62), TEXT),
      faint: read(mix(ink, bg, 48), TEXT),
      ...Object.fromEntries(hues),
    },
  };
}

/** A project's own color, moved only when it would vanish into the background. */
export function projectMark(color: string, tokens: Record<string, string>): string {
  const hex = parseHex(color);
  if (!hex) return color;
  const surfaces = ["canvas", "side", "raised", "selected"].map((name) => hexToRgb(tokens[name]));
  return rgbToHex(readableOn(hexToRgb(hex), surfaces, isLightBackground(tokens.canvas) ? BLACK : WHITE, MARK));
}
