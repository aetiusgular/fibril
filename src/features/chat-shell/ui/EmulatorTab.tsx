import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { ExplorerMenu } from "../../files/ui/ExplorerMenu";
import { ShellIcon, type ShellIconName } from "./ShellIcon";

type Device = { id: string; name: string; os: string; on: boolean };
type Live = { id: string; streamUrl: string | null; wsUrl: string | null };
const LAST = "fibril.emulator";

/** serve-sim takes a touch as one byte, 3, and then JSON with places from 0 to 1. */
export function touchFrame(type: "begin" | "move" | "end", x: number, y: number, edge?: number): Uint8Array<ArrayBuffer> {
  const json = new TextEncoder().encode(JSON.stringify({ type, x, y, ...(edge ? { edge } : {}) }));
  const frame = new Uint8Array(json.length + 1);
  frame[0] = 3;
  frame.set(json, 1);
  return frame;
}

/** A phone on this computer: Apple's simulator or Android's emulator, to look at and touch. */
export function EmulatorTab({ visible, onName }: { visible: boolean; onName: (name: string) => void }) {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [wide, setWide] = useState(false);
  const [shot, setShot] = useState("");
  const [stream, setStream] = useState(0);
  const screen = useRef<HTMLImageElement>(null);
  const socket = useRef<WebSocket | null>(null);
  const from = useRef<{ x: number; y: number; at: number } | null>(null);
  const device = devices?.find((entry) => entry.id === live?.id);
  const look = useCallback(async () => {
    try {
      const found = await invoke<Device[]>("emulator_devices");
      setDevices(found);
      setError("");
      return found;
    } catch (reason) {
      setDevices([]);
      setError(String(reason));
      return [];
    }
  }, []);
  const start = useCallback(async (pick: Device) => {
    setBusy(pick.on ? `Connecting to ${pick.name}…` : `Starting ${pick.name}. The first time takes a minute or two…`);
    setError("");
    try {
      const next = await invoke<Live>("emulator_start", { id: pick.id });
      setLive(next);
      setWide(false);
      setShot("");
      onName(pick.name);
      try { localStorage.setItem(LAST, pick.name); } catch { /* asked again next time */ }
      await look();
    } catch (reason) {
      setError(String(reason));
    }
    setBusy("");
  }, [look, onName]);
  const began = useRef(false);
  useEffect(() => {
    if (!visible || began.current) return;
    began.current = true;
    void look().then((found) => {
      let last = "";
      try { last = localStorage.getItem(LAST) ?? ""; } catch { /* none */ }
      const pick = found.find((entry) => entry.on && entry.name === last) ?? found.find((entry) => entry.on);
      if (pick) void start(pick);
    });
  }, [visible, look, start]);

  // Without a stream, one picture after another while the tab is on screen.
  useEffect(() => {
    if (!live || live.streamUrl || !visible) return;
    let on = true;
    let fails = 0;
    let old = "";
    const next = async () => {
      while (on) {
        try {
          const bytes = await invoke<ArrayBuffer>("emulator_picture", { id: live.id });
          if (!on) return;
          const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
          setShot(url);
          if (old) URL.revokeObjectURL(old);
          old = url;
          fails = 0;
        } catch (reason) {
          fails += 1;
          if (fails > 4) { setError(String(reason)); setLive(null); return; }
        }
        await new Promise((done) => window.setTimeout(done, fails ? 1_000 : 120));
      }
    };
    void next();
    return () => { on = false; if (old) window.setTimeout(() => URL.revokeObjectURL(old), 500); };
  }, [live, visible]);
  useEffect(() => {
    if (!live?.wsUrl) return;
    const ws = new WebSocket(live.wsUrl);
    ws.binaryType = "arraybuffer";
    socket.current = ws;
    return () => { ws.close(); socket.current = null; };
  }, [live, stream]);

  const act = useCallback((action: string) => {
    if (live) invoke("emulator_do", { id: live.id, action }).catch((reason) => setError(String(reason)));
  }, [live]);
  const at = (event: PointerEvent) => {
    const box = screen.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)), y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)) };
  };
  const touch = (type: "begin" | "move" | "end", point: { x: number; y: number }) => {
    // Apple's own swipe home starts at the very bottom, edge 3.
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(touchFrame(type, point.x, point.y, !wide && (from.current?.y ?? point.y) > 0.96 ? 3 : undefined));
  };
  const down = (event: PointerEvent<HTMLImageElement>) => {
    if (event.button !== 0 || !screen.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    from.current = { ...at(event), at: Date.now() };
    touch("begin", from.current);
  };
  const up = (event: PointerEvent<HTMLImageElement>) => {
    const began = from.current;
    if (!began || !screen.current) return;
    const point = at(event);
    touch("end", point);
    from.current = null;
    if (live?.wsUrl) return;
    const { naturalWidth: w, naturalHeight: h } = screen.current;
    const pixel = (p: { x: number; y: number }) => `${Math.min(w - 1, Math.round(p.x * w))},${Math.min(h - 1, Math.round(p.y * h))}`;
    if (Math.hypot((point.x - began.x) * w, (point.y - began.y) * h) < w * 0.02) act(`tap:${pixel(point)}`);
    else act(`swipe:${pixel(began)},${pixel(point)},${Math.max(80, Date.now() - began.at)}`);
  };
  const typed = useRef("");
  const timer = useRef(0);
  const key = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key.length === 1) {
      event.preventDefault();
      typed.current += event.key;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => { act(`text:${typed.current}`); typed.current = ""; }, 250);
    } else if (/^(Enter|Backspace|Tab|Arrow\w+)$/.test(event.key) && !live?.wsUrl) {
      event.preventDefault();
      act(`key:${event.key}`);
    }
  };
  const button = "flex h-[30px] cursor-default items-center gap-2 rounded-lg border border-cs-line px-3 text-[13px] outline-none enabled:hover:bg-cs-selected/55 focus-visible:border-cs-local disabled:opacity-45";
  const small = (icon: ShellIconName, label: string, run: () => void) => <button type="button" aria-label={label} title={label} disabled={!live} onClick={run} className={`${button} w-[30px] justify-center px-0`}><ShellIcon name={icon} size={14} /></button>;
  const source = live?.streamUrl ? `${live.streamUrl}${live.streamUrl.includes("?") ? "&" : "?"}t=${stream}` : shot;
  const list = devices ?? [];
  return (
    <div data-emulator-tab className="flex h-full min-h-0 flex-col bg-cs-side font-sans text-cs-text">
      <header className="flex h-[46px] shrink-0 items-center gap-2 border-b border-cs-line pl-4 pr-3">
        <ShellIcon name="phone" size={15} className="text-cs-muted" />
        <h1 className="truncate text-[13px] font-medium">{device?.name ?? "Phone"}</h1>
        <span role="status" className="min-w-0 flex-1 truncate text-xs text-cs-faint">{busy || (live ? "Connected" : devices ? "" : "Looking for phones…")}</span>
        {list.length ? <button type="button" aria-haspopup="menu" disabled={!!busy} onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); void look(); setMenu({ x: box.left, y: box.bottom + 4 }); }} className={button}>{device ? `${device.name}, ${device.os}` : "Choose a phone"}<ShellIcon name="down" size={11} className="text-cs-faint" /></button> : null}
        <button type="button" disabled={!live} onClick={() => { act(`rotate:${wide ? "portrait" : "landscape"}`); setWide(!wide); }} className={button}><ShellIcon name="rotate" size={13} />Rotate</button>
        {small("home", "Home", () => act("home"))}
        {small("power", "Turn off", () => { act("off"); setLive(null); setShot(""); window.setTimeout(() => void look(), 2_500); })}
      </header>
      <div className="cs-canvas relative min-h-0 flex-1 p-5">
        {live && source ? (
          <div className="flex h-full items-center justify-center">
            <div className="flex max-h-full max-w-full overflow-hidden rounded-[46px] border border-cs-faint/60 bg-cs-side p-2.5" style={{ aspectRatio: undefined }}>
              <img
                ref={screen} src={source} alt={`The screen of ${device?.name ?? "the phone"}`} tabIndex={0} draggable={false} data-phone-screen
                onPointerDown={down} onPointerMove={(event) => { if (from.current) touch("move", at(event)); }} onPointerUp={up} onPointerCancel={() => { from.current = null; }} onKeyDown={key}
                onError={() => { if (live.streamUrl) window.setTimeout(() => setStream((n) => n + 1), 1_500); }}
                className="block max-h-[calc(100vh-150px)] min-h-0 max-w-full touch-none select-none rounded-[36px] outline-none focus-visible:ring-2 focus-visible:ring-cs-local"
              />
            </div>
          </div>
        ) : (
          <Middle>
            {busy ? <p role="status">{busy}</p> : live ? <p role="status">Waiting for its picture…</p> : !devices ? <p>Looking for phones…</p> : list.length ? (
              <ul aria-label="Phones" className="w-[320px] overflow-hidden rounded-[10px] border border-cs-line text-left">
                {list.slice(0, 12).map((entry) => <li key={entry.id} className="border-b border-cs-line last:border-0"><button type="button" onClick={() => void start(entry)} className="flex h-11 w-full cursor-default items-center gap-3 px-3.5 text-[13px] text-cs-text outline-none hover:bg-cs-selected/55 focus-visible:bg-cs-selected"><ShellIcon name="phone" size={14} className="text-cs-muted" /><span className="flex-1 truncate">{entry.name}</span><span className="text-xs text-cs-faint">{entry.os}{entry.on ? ", on" : ""}</span></button></li>)}
              </ul>
            ) : <p>No phone was found. Apple's simulators come with Xcode, Android's emulators with Android Studio.</p>}
          </Middle>
        )}
        {error ? <p role="alert" className="cs-selectable absolute inset-x-5 bottom-4 mx-auto w-fit max-w-xl rounded-lg border border-cs-line bg-(--cs-solid-raised) px-3.5 py-2 text-[13px] leading-[19px] text-cs-wait">{error} <button type="button" onClick={() => { setError(""); void look(); }} className="ml-2 text-cs-text underline">Look again</button></p> : null}
      </div>
      {menu ? (
        <ExplorerMenu
          x={menu.x} y={menu.y} width={260} ariaLabel="Phones" onClose={() => setMenu(null)}
          items={list.map((entry) => ({ kind: "item" as const, id: entry.id, label: `${entry.name}, ${entry.os}`, shortcut: entry.on ? "on" : "" }))}
          onPick={(id) => { setMenu(null); const pick = list.find((entry) => entry.id === id); if (pick) void start(pick); }}
        />
      ) : null}
    </div>
  );
}
const Middle = ({ children }: { children: ReactNode }) => <div className="grid h-full place-items-center text-center text-[13px] leading-5 text-cs-muted">{children}</div>;
