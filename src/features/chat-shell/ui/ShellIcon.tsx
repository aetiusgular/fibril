/** The window's icons, drawn with the design. One 24px stroke path each. */
const PATHS = {
  chat: "M4 5h16v11H9l-5 4z",
  new: "M12 5H5v14h14v-7M18 3l3 3-9 9H9v-3z",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4 4",
  artifact: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM16.5 13v7M13 16.5h7",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
  agents: "M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v5h-4z",
  plug: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4",
  folder: "M3 6h6l2 2h10v11H3z",
  repo: "M6 3h13v15H6a2 2 0 0 0 0 3h13M6 3a2 2 0 0 0-2 2v14M9 7h6",
  branch: "M7 4v12M7 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM17 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM17 9c0 4-10 2-10 7",
  terminal: "M4 5h16v14H4zM7 9l3 3-3 3M12 15h5",
  file: "M6 3h8l4 4v14H6zM14 3v4h4",
  check: "M5 12l5 5 9-10",
  x: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  down: "M6 9l6 6 6-6",
  right: "M9 6l6 6-6 6",
  gear: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1",
  side: "M4 5h16v14H4zM15 5v14",
  send: "M12 19V5M6 11l6-6 6 6",
  stop: "M7 7h10v10H7z",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 8.5h.01",
  diff: "M12 4v8M8 8h8M8 18h8",
  lock: "M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3",
  more: "M5 12h.1M12 12h.1M19 12h.1",
  cloud: "M7 18a4 4 0 0 1 0-8 5 5 0 0 1 9.6-1A4.5 4.5 0 0 1 17 18z",
  chip: "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4",
  alert: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5v5.5M12 16.2h.01",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4",
  pin: "M9 4h6l-1 6 3 3H7l3-3zM12 13v7",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  expand: "M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7",
  back: "M15 6l-6 6 6 6",
  fwd: "M9 6l6 6-6 6",
  gauge: "M4 18a9 9 0 1 1 16 0M12 14l4-5",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  spark: "M12 3v6M12 15v6M3 12h6M15 12h6",
  split: "M4 5h16v14H4zM4 13h16",
  splitRight: "M4 5h16v14H4zM12 5v14",
  download: "M12 4v11M7 11l5 5 5-5M5 20h14",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3.5 6 3.5 9s-.5 6-3.5 9c-3-3-3.5-6-3.5-9s.5-6 3.5-9z",
  phone: "M7 3h10v18H7zM11 18h2",
  folderPlus: "M3 6h6l2 2h10v11H3zM12 11v5M9.5 13.5h5",
  filePlus: "M6 3h8l4 4v14H6zM14 3v4h4M12 11v6M9 14h6",
  refresh: "M19.5 14a8 8 0 1 1-1.6-7.4L20 9M20 4v5h-5",
  pencil: "M4 20l1-5L16 4l4 4L9 19z",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5",
  home: "M4 11l8-7 8 7v9H4zM10 20v-6h4v6",
  screen: "M3 5h18v11H3zM9 20h6M12 16v4",
  drive: "M4 13h16v6H4zM4 13l3-8h10l3 8M16.5 16h.01",
  machine: "M4 4h16v7H4zM4 13h16v7H4zM7.5 7.5h.01M7.5 16.5h.01",
  music: "M9 18V6l11-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  film: "M4 5h16v14H4zM8 5v14M16 5v14M4 10h4M4 14h4M16 10h4M16 14h4",
  power: "M12 3v8M7 6a8 8 0 1 0 10 0",
  rotate: "M4.5 14a8 8 0 1 0 1.6-7.4L4 9M4 4v5h5",
  quote: "M5 7h5v5c0 3-1.5 4.5-4 5M14 7h5v5c0 3-1.5 4.5-4 5M10 12H5V7M19 12h-5V7",
  bolt: "M13 3L5 14h6l-1 7 8-11h-6z",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  collapse: "M4 5l4 4-4 4M12 6h8M12 12h8M12 18h8",
  pointer: "M5 4l15 6-6.5 2.5L11 19z",
} as const;

export type ShellIconName = keyof typeof PATHS;

export function ShellIcon({
  name,
  size = 16,
  color,
  className = "",
}: {
  name: ShellIconName;
  size?: number;
  color?: string;
  className?: string;
}) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`shrink-0 ${className}`}
      style={color ? { color } : undefined}
    >
      <path
        d={PATHS[name]}
        stroke="currentColor"
        strokeWidth={name === "more" ? 3.4 : name === "list" ? 2 : 1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
