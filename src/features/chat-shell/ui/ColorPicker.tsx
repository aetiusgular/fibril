import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { hexToHsv, hsvToHex, parseHex, type Hsv } from "../model/chatTheme";

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** A field of shades and a bar of hues. The hue is held here, since gray and black have none of their own. */
export function ColorPicker({ value, onPick, onReset }: { value: string; onPick: (hex: string) => void; onReset: () => void }) {
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value));
  const [text, setText] = useState(value);
  const shown = useRef(value);
  useEffect(() => {
    if (value === shown.current) return;
    shown.current = value;
    const next = hexToHsv(value);
    setHsv((now) => (next[1] === 0 || next[2] === 0 ? [now[0], next[1], next[2]] : next));
    setText(value);
  }, [value]);
  const set = (next: Hsv) => {
    const hex = hsvToHex(next);
    setHsv(next);
    setText(hex);
    shown.current = hex;
    onPick(hex);
  };
  const [hue, saturation, brightness] = hsv;
  const at = (event: PointerEvent<HTMLElement>): [number, number] => {
    const box = event.currentTarget.getBoundingClientRect();
    return [clamp((event.clientX - box.left) / box.width), clamp((event.clientY - box.top) / box.height)];
  };
  const drag = (use: (x: number, y: number) => void) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => { event.currentTarget.setPointerCapture(event.pointerId); use(...at(event)); },
    onPointerMove: (event: PointerEvent<HTMLElement>) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) use(...at(event)); },
  });
  const keys = (event: KeyboardEvent, move: (x: number, y: number) => void) => {
    const by = event.shiftKey ? 0.1 : 0.01;
    const step = ({ ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] } as Record<string, [number, number]>)[event.key];
    if (!step) return;
    event.preventDefault();
    move(...step);
  };
  const dot = "pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_#00000066]";
  return (
    <div className="flex w-[248px] flex-col gap-3.5 p-3.5 font-sans text-cs-text">
      <div
        role="slider" tabIndex={0} aria-label="Shade" aria-valuetext={`${Math.round(saturation * 100)}% saturation, ${Math.round(brightness * 100)}% brightness`} aria-valuenow={Math.round(brightness * 100)}
        {...drag((x, y) => set([hue, x, 1 - y]))} onKeyDown={(event) => keys(event, (x, y) => set([hue, clamp(saturation + x), clamp(brightness - y)]))}
        className="relative h-[156px] touch-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-cs-local"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hue} 100% 50%))` }}
      >
        <span className={dot} style={{ left: `${saturation * 100}%`, top: `${(1 - brightness) * 100}%` }} />
      </div>
      <div
        role="slider" tabIndex={0} aria-label="Hue" aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(hue)}
        {...drag((x) => set([x * 360, saturation, brightness]))} onKeyDown={(event) => keys(event, (x) => set([Math.min(360, Math.max(0, hue + x * 360)), saturation, brightness]))}
        className="relative h-3 touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-cs-local"
        style={{ background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)" }}
      >
        <span className={dot} style={{ left: `${(hue / 360) * 100}%`, top: "50%" }} />
      </div>
      <div className="flex items-center gap-2.5">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-cs-line px-2.5 focus-within:border-cs-local">
          <span className="size-3.5 shrink-0 rounded border border-cs-faint" style={{ background: value }} />
          <input aria-label="Color code" value={text} spellCheck={false} maxLength={7} onChange={(event) => { setText(event.target.value); const color = parseHex(event.target.value); if (color && event.target.value.replace("#", "").length === 6) { shown.current = color; setHsv(hexToHsv(color)); onPick(color); } }} className="min-w-0 flex-1 bg-transparent font-mono text-xs uppercase outline-none" />
        </label>
        <button type="button" onClick={onReset} className="cursor-default rounded px-1 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-1 focus-visible:ring-cs-local">Reset</button>
      </div>
    </div>
  );
}
