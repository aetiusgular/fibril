import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const css = readFileSync("src/styles/index.css", "utf8");
const light = css.slice(css.indexOf("html.theme-light {"), css.indexOf("}", css.indexOf("html.theme-light {")));
const files = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(folder, entry.name))
      : /\.tsx?$/.test(entry.name) && !entry.name.includes(".test.")
        ? [join(folder, entry.name)]
        : [],
  );

/** Relative luminance of `oklch(L% C H)`. */
function luminance(oklch: string): number {
  const [l, c, h] = oklch.match(/[\d.]+/g)!.map(Number);
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const [x, y, z] = [
    l / 100 + 0.3963377774 * a + 0.2158037573 * b,
    l / 100 - 0.1055613458 * a - 0.0638541728 * b,
    l / 100 - 0.0894841775 * a - 1.291485548 * b,
  ].map((value) => value ** 3);
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return (
    0.2126 * clamp(4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z) +
    0.7152 * clamp(-1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z) +
    0.0722 * clamp(-0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z)
  );
}

// Tailwind's 200 to 400 are nearly white. As text they need a dark window.
it("gives every pale color that text uses a tone that reads on a light window", () => {
  const used = new Set<string>();
  for (const file of files("src"))
    for (const [, name] of readFileSync(file, "utf8").matchAll(
      /(?<!dark:)\btext-((?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400))\b/g,
    ))
      used.add(name);
  expect(used.size).toBeGreaterThan(5);
  const page = 0.9; // #f2f2f2, about the darkest surface text sits on
  const weak = [...used].filter((name) => {
    const tone = light.match(new RegExp(`--color-${name}: (oklch\\([^)]*\\))`))?.[1];
    return !tone || (page + 0.05) / (luminance(tone) + 0.05) < 4.5;
  });
  expect(weak).toEqual([]);
});
