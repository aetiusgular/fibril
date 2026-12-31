import { useEffect, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import { type HeldKeys, PastedKeys } from "./PastedKeys";
import { detectPastedSecrets } from "./pastedSecret";

/** Writes text where the cursor is, as if it had been typed. */
function writeInto(field: HTMLTextAreaElement, text: string) {
  if (!text) return;
  field.focus();
  field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Holds back keys pasted into a text field inside it, as the message box does. */
export function KeyGuard({ cwd, canSave = true, children }: { cwd?: string; canSave?: boolean; children: ReactNode }) {
  const [held, setHeld] = useState<readonly { field: HTMLTextAreaElement; key: HeldKeys[number] }[]>([]);
  const plain = useRef(false);
  // A field that is gone, such as a message no longer edited, takes its keys along.
  useEffect(() => {
    if (held.some(({ field }) => !field.isConnected)) setHeld(held.filter(({ field }) => field.isConnected));
  });
  const onPaste = (event: ClipboardEvent) => {
    const asIs = plain.current;
    plain.current = false;
    const field = event.target;
    if (asIs || !(field instanceof HTMLTextAreaElement)) return;
    const found = detectPastedSecrets(event.clipboardData.getData("text/plain"));
    if (!found) return;
    event.preventDefault();
    event.stopPropagation();
    setHeld((now) => [...now, ...found.secrets.filter(({ value }) => !now.some((one) => one.field === field && one.key.value === value)).map((key) => ({ field, key }))]);
    writeInto(field, found.text);
  };
  const drop = (used: HeldKeys) => setHeld((now) => now.filter(({ key }) => !used.includes(key)));
  return (
    // Cmd+Shift+V pastes a key as it is.
    <div className="shrink-0" onPasteCapture={onPaste} onKeyDownCapture={(event) => { plain.current = (event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "v"; }}>
      {children}
      {[...new Set(held.map(({ field }) => field))].map((field, at) => {
        const keys = held.filter((one) => one.field === field).map(({ key }) => key);
        return <PastedKeys key={at} keys={keys} cwd={cwd} canSave={canSave} onInsert={(text, used) => { drop(used); writeInto(field, text); }} onDrop={() => drop(keys)} />;
      })}
    </div>
  );
}
