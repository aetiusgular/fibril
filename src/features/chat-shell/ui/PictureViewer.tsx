import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { save } from "../../../platform/tauri/dialogs";
import { LAYER } from "../../../shared/lib/layers";
import type { SessionToolImage } from "../../tool-images/model/sessionToolImages";
import { useToolImage, useToolImageThumbnail } from "../../tool-images/ui/useToolImage";
import { sendToChatBox } from "../model/chatAttach";
import { pictureAt } from "../model/pictures";
import { useShell } from "./ShellContext";
import { ShellIcon, type ShellIconName } from "./ShellIcon";

/** Every picture of a chat, one at a time: step, mark up, save, or open the page it shows. */
export function PictureViewer({ sessionId, images, index, onSelect, onClose }: {
  sessionId?: string; images: readonly SessionToolImage[]; index: number; onSelect: (id: string) => void; onClose: () => void;
}) {
  const shell = useShell();
  const image = images[index];
  const { url, failed } = useToolImage(image.ref.path);
  const about = pictureAt(images, index);
  const [marking, setMarking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  useEffect(() => setNote(null), [image.ref.id]);
  const step = useCallback((by: number) => { const next = images[index + by]; if (next) onSelect(next.ref.id); }, [images, index, onSelect]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape") { if (marking) setMarking(false); else onClose(); }
      else if (!marking && event.key === "ArrowLeft") step(-1);
      else if (!marking && event.key === "ArrowRight") step(1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [marking, onClose, step]);
  const download = async () => {
    try {
      const to = await save({ title: "Save picture", defaultPath: `${about.name.replace(/[^\w.-]+/g, "-").slice(0, 60) || "picture"}.png`, filters: [{ name: "PNG", extensions: ["png"] }], picture: image.ref.path });
      if (!to) return;
      await invoke("chat_picture_save", { from: image.ref.path, to });
      setNote("Saved");
    } catch (error) {
      setNote(String(error));
    }
  };
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`Picture ${index + 1} of ${images.length}: ${about.name}`} data-picture-viewer className="fixed inset-0 flex flex-col bg-black/93 font-sans text-cs-text" style={{ zIndex: LAYER.dialog }} onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <header className="flex h-[70px] shrink-0 items-center gap-2 px-7">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium leading-5">{about.name}</p>
          <p className="truncate text-[13px] leading-[18px] text-cs-muted" aria-live="polite">{note ?? `${index + 1} of ${images.length}, step "${image.title}"`}</p>
        </div>
        {marking ? null : (
          <>
            {sessionId && url ? <Tool ref_={first} icon="pencil" label="Annotate" onClick={() => setMarking(true)} /> : null}
            {about.url && shell ? <Tool icon="globe" label="Open the page" onClick={() => { onClose(); shell.openPage(about.url!); }} /> : null}
            <Tool icon="download" name="Save picture" onClick={() => void download()} />
            <Tool icon="x" name="Close" onClick={onClose} />
          </>
        )}
      </header>
      {marking && url && sessionId ? (
        <Markup url={url} onCancel={() => setMarking(false)} onDone={(file) => { sendToChatBox(sessionId, { files: [file] }); onClose(); }} />
      ) : (
        <>
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-28" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
            {failed ? <p role="alert" className="text-sm text-cs-muted">This picture is no longer on disk.</p> : url ? <img data-picture src={url} alt={about.name} draggable={false} className="max-h-full max-w-full rounded-md object-contain" /> : null}
            {images.length > 1 ? (
              <>
                <Step name="Previous picture" icon="back" off={index === 0} onClick={() => step(-1)} side="left-16" />
                <Step name="Next picture" icon="fwd" off={index === images.length - 1} onClick={() => step(1)} side="right-16" />
              </>
            ) : null}
          </div>
          <div className="flex h-[104px] shrink-0 items-center justify-center gap-3 overflow-x-auto px-7">
            {images.length > 1 ? images.map((entry, at) => <Small key={entry.ref.id} entry={entry} on={at === index} name={`Picture ${at + 1}`} onClick={() => onSelect(entry.ref.id)} />) : null}
          </div>
        </>
      )}
    </div>,
    document.body,
  );
}

function Tool({ icon, label, name, onClick, ref_ }: { icon: ShellIconName; label?: string; name?: string; onClick: () => void; ref_?: React.Ref<HTMLButtonElement> }) {
  return (
    <button ref={ref_} type="button" aria-label={label ?? name} title={label ? undefined : name} onClick={onClick} className="flex h-8 shrink-0 cursor-default items-center gap-2 rounded-lg bg-cs-selected px-2.5 text-[13px] outline-none hover:bg-cs-line focus-visible:ring-2 focus-visible:ring-cs-local">
      <ShellIcon name={icon} size={14} />{label}
    </button>
  );
}
function Step({ name, icon, off, onClick, side }: { name: string; icon: ShellIconName; off: boolean; onClick: () => void; side: string }) {
  return (
    <button type="button" aria-label={name} aria-disabled={off} onClick={onClick} className={`absolute top-1/2 grid size-[42px] -translate-y-1/2 cursor-default place-items-center rounded-full bg-cs-selected outline-none hover:bg-cs-line focus-visible:ring-2 focus-visible:ring-cs-local aria-disabled:opacity-35 ${side}`}><ShellIcon name={icon} size={16} /></button>
  );
}
function Small({ entry, on, name, onClick }: { entry: SessionToolImage; on: boolean; name: string; onClick: () => void }) {
  const { url } = useToolImageThumbnail(entry.ref.path, true);
  const own = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (on) own.current?.scrollIntoView?.({ inline: "center", block: "nearest" }); }, [on]);
  return (
    <button ref={own} type="button" aria-label={name} aria-current={on || undefined} onClick={onClick} className={`h-[46px] w-[73px] shrink-0 cursor-default overflow-hidden rounded-[5px] border-2 outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${on ? "border-cs-local" : "border-transparent opacity-60 hover:opacity-100"}`}>
      {url ? <img src={url} alt="" draggable={false} className="size-full object-cover object-top" /> : null}
    </button>
  );
}

type Shape = "pen" | "box" | "arrow";
type Mark = { kind: Shape; points: [number, number][] } | { kind: "text"; points: [number, number][]; text: string };
type Kind = Mark["kind"];
const COLOR = "#ff4d3d";

export function drawMark(ctx: CanvasRenderingContext2D, mark: Mark, width: number) {
  const [a] = mark.points;
  const b = mark.points[mark.points.length - 1];
  ctx.strokeStyle = COLOR;
  ctx.fillStyle = COLOR;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (mark.kind === "text") {
    ctx.font = `600 ${width * 6}px "Inter Variable", system-ui, sans-serif`;
    ctx.textBaseline = "top";
    ctx.fillText(mark.text, ...a);
    return;
  }
  if (mark.kind === "pen") mark.points.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  else if (mark.kind === "box") ctx.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  else {
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const head = width * 5;
    ctx.moveTo(...a);
    ctx.lineTo(...b);
    for (const turn of [-0.5, 0.5]) {
      ctx.moveTo(...b);
      ctx.lineTo(b[0] - head * Math.cos(angle + turn), b[1] - head * Math.sin(angle + turn));
    }
  }
  ctx.stroke();
}

/** Draws on a copy of a picture and hands the copy to the chat box. */
export function Markup({ url, onCancel, onDone }: { url: string; onCancel: () => void; onDone: (file: File) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const picture = useRef<HTMLImageElement | null>(null);
  const [ready, setReady] = useState(false);
  const [kind, setKind] = useState<Kind>("box");
  const [marks, setMarks] = useState<Mark[]>([]);
  const [draft, setDraft] = useState<Mark | null>(null);
  const [typing, setTyping] = useState<{ at: [number, number]; left: number; top: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const image = new Image();
    image.onload = () => { picture.current = image; setReady(true); };
    image.onerror = () => setError("This picture could not be read.");
    image.src = url;
  }, [url]);
  const width = picture.current ? Math.max(3, Math.round(picture.current.naturalWidth / 280)) : 3;
  useEffect(() => {
    const target = canvas.current;
    const image = picture.current;
    const ctx = target?.getContext("2d");
    if (!target || !image || !ctx) return;
    target.width = image.naturalWidth;
    target.height = image.naturalHeight;
    ctx.drawImage(image, 0, 0);
    for (const mark of draft ? [...marks, draft] : marks) drawMark(ctx, mark, width);
  }, [ready, marks, draft, width]);
  const at = (event: ReactPointerEvent): [number, number] => {
    const box = canvas.current!.getBoundingClientRect();
    return [((event.clientX - box.left) / box.width) * canvas.current!.width, ((event.clientY - box.top) / box.height) * canvas.current!.height];
  };
  const finish = () => canvas.current?.toBlob((blob) => (blob ? onDone(new File([blob], "annotated.png", { type: "image/png" })) : setError("The picture could not be saved.")), "image/png");
  const TOOLS: [Kind, ShellIconName, string][] = [["box", "stop", "Box"], ["arrow", "fwd", "Arrow"], ["pen", "pencil", "Pen"], ["text", "chat", "Text"]];
  return (
    <div data-markup className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 items-center justify-center px-28">
        <div className="relative flex max-h-full max-w-full">
          <canvas
            ref={canvas} aria-label="Draw on the picture" className="max-h-[calc(100vh-190px)] max-w-full cursor-crosshair touch-none rounded-md"
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              const point = at(event);
              if (kind === "text") {
                event.preventDefault();
                const box = canvas.current!.getBoundingClientRect();
                setTyping({ at: point, left: event.clientX - box.left, top: event.clientY - box.top });
                return;
              }
              event.currentTarget.setPointerCapture(event.pointerId);
              setDraft({ kind, points: [point, point] });
            }}
            onPointerMove={(event) => {
              if (!draft || draft.kind === "text") return;
              const point = at(event);
              setDraft({ kind: draft.kind, points: draft.kind === "pen" ? [...draft.points, point] : [draft.points[0], point] });
            }}
            onPointerUp={() => { if (draft) setMarks((now) => [...now, draft]); setDraft(null); }}
            onPointerCancel={() => setDraft(null)}
          />
          {typing ? (
            <input
              autoFocus aria-label="Text to add" className="absolute w-60 rounded border border-cs-local bg-cs-canvas px-2 py-1 text-sm outline-none" style={{ left: typing.left, top: typing.top }}
              onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { event.stopPropagation(); event.currentTarget.value = ""; event.currentTarget.blur(); } }}
              onBlur={(event) => { const text = event.target.value.trim(); if (text) setMarks((now) => [...now, { kind: "text", points: [typing.at], text }]); setTyping(null); }}
            />
          ) : null}
        </div>
      </div>
      <div className="flex h-[104px] shrink-0 items-center justify-center gap-2">
        {error ? <p role="alert" className="text-sm text-cs-bad">{error}</p> : null}
        <div role="radiogroup" aria-label="Marker" className="flex gap-1 rounded-lg bg-cs-raised p-1">
          {TOOLS.map(([id, icon, name]) => <button key={id} type="button" role="radio" aria-checked={kind === id} onClick={() => setKind(id)} className={`flex h-7 cursor-default items-center gap-1.5 rounded-md px-2.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-cs-local ${kind === id ? "bg-cs-selected" : "text-cs-muted hover:text-cs-text"}`}><ShellIcon name={icon} size={13} />{name}</button>)}
        </div>
        <button type="button" disabled={marks.length === 0} onClick={() => setMarks((now) => now.slice(0, -1))} className="h-8 cursor-default rounded-lg px-3 text-[13px] text-cs-muted outline-none enabled:hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40">Undo</button>
        <button type="button" onClick={onCancel} className="h-8 cursor-default rounded-lg px-3 text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:ring-2 focus-visible:ring-cs-local">Cancel</button>
        <button type="button" disabled={!ready} onClick={finish} className="h-8 cursor-default rounded-lg bg-cs-text px-3 text-[13px] font-medium text-cs-canvas outline-none enabled:hover:opacity-90 focus-visible:ring-2 focus-visible:ring-cs-local disabled:opacity-40">Add to chat</button>
      </div>
    </div>
  );
}
