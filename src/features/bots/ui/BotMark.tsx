/** A bot's picture: its first letter on its color. */
export function BotMark({ name, color, size = 18 }: { name: string; color: string; size?: number }) {
  return (
    <span aria-hidden className="grid shrink-0 place-items-center rounded-[6px] font-semibold leading-none text-[#101114]" style={{ background: color, width: size, height: size, fontSize: Math.round(size * 0.58) }}>
      {[...name.trim()][0]?.toUpperCase() ?? "B"}
    </span>
  );
}
