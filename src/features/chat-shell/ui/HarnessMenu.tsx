import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { getHarnessAvailabilitySnapshot, subscribeHarnessAvailability } from "../../../integrations/harness/core/availabilityState";
import { Popover } from "../../../shared/ui/Popover";
import { keybindingPressed } from "../../settings/model/settings";
import { isProviderHidden } from "../../sessions/model/projectProviders";
import {
  getModelSnapshot, getPickerVisibilitySnapshot, isPickerProviderVisible, modelEffortLabel, modelEffortSetting, modelLabelFor, subscribeModels, subscribePickerVisibility,
} from "../../sessions/model/models";
import { HARNESSES, HARNESS_TITLE, type HarnessId } from "../../sessions/model/session";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import { useModelSource } from "../../sessions/ui/modelSource";
import { isYours, modelPlace, PLACE_LABEL, type ModelPlace } from "../model/modelPlace";
import { getSignedIn, subscribeSignedIn } from "../../../integrations/harness/core/signInState";
import { ConnectProvider } from "./ConnectProvider";
import { HarnessSetup } from "./HarnessSetup";
import { ShellIcon } from "./ShellIcon";
import { useShell } from "./ShellContext";

/** What signs in to a program in a terminal, for those that can tell whether they are. */
const SIGN_IN_THERE: Partial<Record<HarnessId, string>> = { claude: "claude auth login", codex: "codex login" };

/** The chat box's harness and model, and the two-column menu that changes them. */
export function HarnessMenu({ harness, model, values, project, allowed, disabled, hotkeys = false, onChange, onSettings, onClose }: {
  harness: HarnessId; model: string; values?: Record<string, string>; project?: string; allowed?: readonly HarnessId[]; disabled?: boolean;
  /** This box's pane is the one the keyboard belongs to. */
  hotkeys?: boolean;
  onChange: (harness: HarnessId, model: string) => void; onSettings: (values: Record<string, string>) => void; onClose: () => void;
}) {
  const source = useModelSource();
  const shell = useShell();
  useSyncExternalStore(subscribeModels, getModelSnapshot, getModelSnapshot);
  useSyncExternalStore(subscribeHarnessAvailability, getHarnessAvailabilitySnapshot, getHarnessAvailabilitySnapshot);
  useSyncExternalStore(subscribePickerVisibility, getPickerVisibilitySnapshot, getPickerVisibilitySnapshot);
  const signedIn = useSyncExternalStore(subscribeSignedIn, getSignedIn, getSignedIn);
  const [open, setOpen] = useState(false);
  // Beside the menu, not in it: a click in that window would close the menu.
  const [connecting, setConnecting] = useState<HarnessId | null>(null);
  const [shown, setShown] = useState<HarnessId>(harness);
  const [query, setQuery] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  /** What was just typed over the lists, to go to the row that starts with it. */
  const typed = useRef({ text: "", at: 0 });
  const current = source.resolve(harness, model);
  const place = modelPlace(current);
  const placeText = (where: ModelPlace) => (where === "local" && source.machine ? `On ${source.machine}` : PLACE_LABEL[where]);
  const effort = modelEffortLabel(current, values);
  const name = modelLabelFor(current, model).replace(/^Claude /, "");
  // A machine's answer brings a new source: asking again for each would never
  // end, and would throw out the harness picked meanwhile.
  const asks = useRef(source);
  asks.current = source;
  useEffect(() => {
    if (!open) return;
    setShown(harness);
    setQuery("");
    asks.current.refresh([harness]);
  }, [open, harness]);
  const harnesses = useMemo(() => {
    const list = HARNESSES.filter((id) => (!allowed || allowed.includes(id)) && isPickerProviderVisible(id) && !isProviderHidden(project, id));
    // What is installed first, in the app's own order, and the current one leading.
    return [...list].sort((a, b) => Number(b === harness) - Number(a === harness) || Number(source.available(b)) - Number(source.available(a)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, harness, project, source, open, getHarnessAvailabilitySnapshot(), getPickerVisibilitySnapshot()]);
  // Your own machines first; a sort keeps the rest as it was.
  /** A program there that no one is signed in to. Codex needs no account for models of your own. */
  const signedOut = (id: HarnessId) => !!source.machine && source.available(id) && source.signedIn?.(id) === false && !(id === "codex" && source.modelsFor(id).some((item) => isYours(modelPlace(item))));
  const all = [...source.modelsFor(shown)].sort((a, b) => Number(isYours(modelPlace(b))) - Number(isYours(modelPlace(a))));
  const models = query.trim() ? all.filter((item) => `${item.name} ${item.provider?.name ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())) : all;
  // A long list opens at the model in use.
  const list = useRef<HTMLDivElement>(null);
  const filled = all.length > 0;
  useEffect(() => {
    if (open && filled) list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "center" });
  }, [open, shown, filled]);
  const chosen = shown === harness ? current : undefined;
  const effortSetting = chosen ? modelEffortSetting(chosen) : undefined;
  const effortValue = effortSetting ? (values?.[effortSetting.id] ?? effortSetting.value) : undefined;
  const close = () => {
    setOpen(false);
    onClose();
  };
  const toggle = useRef(() => undefined as void);
  toggle.current = () => (open ? close() : setOpen(true));
  useEffect(() => {
    if (!hotkeys || disabled) return;
    let last = -Infinity;
    const press = () => {
      // On a Mac the menu bar and the page can both report the same press.
      const now = performance.now();
      if (now - last < 80) return;
      last = now;
      toggle.current();
    };
    const inTerminal = (target: EventTarget | null) => target instanceof Element && !!target.closest(".fibril-terminal");
    // A page such as a project's lies over the panes and has a box of its own.
    const covered = () => !!button.current?.closest('[aria-hidden="true"]');
    const onKey = (event: KeyboardEvent) => {
      const usual = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && (event.key === "." || event.code === "Period");
      if (event.isComposing || !keybindingPressed("App: Switch Model", event, usual) || inTerminal(event.target) || covered()) return;
      event.preventDefault();
      event.stopPropagation();
      press();
    };
    const onMenu = () => void (inTerminal(document.activeElement) || covered() || press());
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("open_model_picker", onMenu);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("open_model_picker", onMenu);
    };
  }, [hotkeys, disabled]);
  const move = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const column = (event.target as HTMLElement).closest<HTMLElement>("[data-menu-column]");
    const items = [...(column?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % Math.max(items.length, 1)]?.focus();
    } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      if ((event.target as HTMLElement).tagName === "INPUT") return;
      const next = event.currentTarget.querySelector<HTMLElement>(`[data-menu-column="${event.key === "ArrowRight" ? "models" : "harnesses"}"] button[aria-current="true"], [data-menu-column="${event.key === "ArrowRight" ? "models" : "harnesses"}"] button`);
      event.preventDefault();
      next?.focus();
    } else if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey && (event.target as HTMLElement).tagName !== "INPUT") {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 800 ? typed.current.text : "") + event.key.toLowerCase(), at: now };
      const found = items.find((item) => item.textContent?.trim().toLowerCase().startsWith(typed.current.text));
      found?.focus();
    }
  };
  return (
    <>
      <button
        ref={button} type="button" data-harness-menu disabled={disabled} aria-haspopup="dialog" aria-expanded={open}
        aria-label={`Harness and model: ${[HARNESS_TITLE[harness], name, effort].filter(Boolean).join(", ")}`}
        title={[HARNESS_TITLE[harness], name, effort, placeText(place)].filter(Boolean).join(", ")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen(!open)}
        className="flex h-7 min-w-0 cursor-default items-center gap-1.5 rounded-[7px] bg-cs-selected px-2.5 text-[13px] text-cs-muted outline-none hover:brightness-110 @max-3xs:justify-center @max-3xs:px-1.5 focus-visible:ring-1 focus-visible:ring-cs-local"
      >
        <ShellIcon name={isYours(place) ? "chip" : "cloud"} size={14} className={`@max-3xs:hidden ${isYours(place) ? "text-cs-local" : ""}`} />
        {/* The same model can run in two harnesses, so a narrow box keeps the mark. */}
        <HarnessIcon harness={harness} className="size-3.5 shrink-0 @lg:hidden" />
        <span className="shrink-0 @max-lg:hidden">{HARNESS_TITLE[harness]}</span>
        <span data-model-name className="@max-3xs:hidden min-w-0 truncate font-medium text-cs-text">{name}</span>
        {effort ? <span className="shrink-0 @max-sm:hidden">{effort}</span> : null}
        <ShellIcon name="down" size={12} className="text-cs-faint @max-3xs:hidden" />
      </button>
      {connecting ? <ConnectProvider harness={connecting} onClose={() => setConnecting(null)} /> : null}
      {open ? (
        <Popover anchor={button} side="top" align="end" gap={8} width={540} rounded="rounded-xl" role="dialog" aria-label="Harness and model" onDismiss={close} onKeyDown={move} data-harness-popover>
          <div className="flex h-[min(340px,56vh)] bg-cs-raised text-cs-text">
            <div data-menu-column="harnesses" className="flex w-[208px] shrink-0 flex-col border-r border-cs-line p-1.5">
              <div className="flex h-8 shrink-0 items-center px-2.5 text-xs text-cs-muted">Harness</div>
              <div className="cs-scroll min-h-0 flex-1 overflow-y-auto">
                {harnesses.map((id) => {
                  const ready = source.available(id);
                  return (
                    <button
                      key={id} type="button" autoFocus={id === harness} aria-current={id === shown} onClick={() => { setShown(id); setQuery(""); source.refresh([id]); }}
                      className={`flex h-[34px] w-full cursor-default items-center gap-2 rounded-lg px-2.5 text-left text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-cs-local ${id === shown ? "bg-cs-selected font-medium" : ready ? "hover:bg-cs-selected/55" : "text-cs-muted hover:bg-cs-selected/55"}`}
                    >
                      <span className="flex-1 truncate">{HARNESS_TITLE[id]}</span>
                      <span className="text-xs font-normal text-cs-faint">{!ready ? "install" : (source.machine ? signedOut(id) : signedIn[id] === false) ? "sign in" : id === harness ? "in use" : ""}</span>
                    </button>
                  );
                })}
              </div>
              {source.machine ? null : <button
                type="button" onClick={() => { close(); shell?.addHarness(); }}
                className="mt-1 flex h-9 shrink-0 cursor-default items-center gap-2.5 border-t border-cs-line px-2.5 text-left text-[13px] text-cs-muted outline-none hover:text-cs-text focus-visible:text-cs-local"
              >
                <ShellIcon name="plus" size={14} />
                Add through ACP
              </button>}
            </div>
            <div data-menu-column="models" className="flex min-w-0 flex-1 flex-col p-1.5">
              <div className="flex h-8 shrink-0 items-center gap-2 px-2.5 text-xs text-cs-muted">
                <span className="flex-1">Model</span>
                {all.length > 8 ? (
                  <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a model" aria-label="Find a model" className="w-36 bg-transparent text-right text-xs text-cs-text outline-none placeholder:text-cs-faint" />
                ) : null}
              </div>
              <div ref={list} className="cs-scroll min-h-0 flex-1 overflow-y-auto">
                {signedOut(shown) ? (
                  <div role="status" data-signed-out={shown} className="cs-selectable mx-1 mb-1.5 rounded-[10px] border border-cs-line px-3.5 py-2 text-[13px] leading-5">
                    <p>{HARNESS_TITLE[shown]} is not signed in on {source.machine}. A sign-in on this computer does not count there.</p>
                    <p className="text-cs-muted">In a terminal on {source.machine}, run <code className="font-mono text-xs text-cs-text">{SIGN_IN_THERE[shown]}</code> and open this menu again. Until then the list can be out of date.</p>
                  </div>
                ) : null}
                {source.machine ? null : <HarnessSetup key={shown} harness={shown} className="mx-1 mb-1.5" onConnect={(id) => { close(); setConnecting(id); }} />}
                {source.available(shown) || !source.probed() ? (
                  models.map((item) => {
                    const on = shown === harness && item.id === current.id;
                    return (
                      <button
                        key={item.id} type="button" aria-current={on} data-model-row={item.id}
                        onClick={() => { onChange(item.harness, item.id); if (shown !== harness) close(); }}
                        className={`flex min-h-11 w-full cursor-default items-center gap-2 rounded-lg px-2.5 py-1 text-left outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-cs-local ${on ? "bg-cs-selected" : "hover:bg-cs-selected/55"}`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] leading-[18px]">{item.name.replace(/^Claude /, "")}</span>
                          <span className="block truncate text-[13px] leading-[18px] text-cs-muted">{[placeText(modelPlace(item)) || (item.harness === "codex" ? "Through your Codex settings" : ""), item.provider?.name].filter(Boolean).join(", ")}</span>
                        </span>
                        {on ? <ShellIcon name="check" size={15} /> : null}
                      </button>
                    );
                  })
                ) : source.machine ? (
                  <div className="px-2.5 py-2 text-[13px] leading-[19px] text-cs-muted">{HARNESS_TITLE[shown]} isn't installed on {source.machine}.</div>
                ) : null}
                {source.available(shown) && models.length === 0 ? <p className="px-2.5 py-2 text-[13px] text-cs-muted">{query ? "No model matches." : "Asking it for its models…"}</p> : null}
              </div>
              {effortSetting ? (
                // Five levels do not fit beside the word, so they get the line below it.
                <div className={`mt-1 flex min-h-9 shrink-0 flex-wrap items-center gap-0.5 border-t border-cs-line pt-1 ${effortSetting.options.length > 4 ? "pl-0.5" : "pl-2.5"}`}>
                  <span className={`text-[13px] text-cs-muted ${effortSetting.options.length > 4 ? "basis-full pl-2 pt-1" : "mr-auto"}`}>Effort</span>
                  {effortSetting.options.map((option) => (
                    <button
                      key={option.value} type="button" aria-pressed={option.value === effortValue}
                      onClick={() => onSettings({ ...values, [effortSetting.id]: option.value })}
                      className={`h-[26px] cursor-default rounded-md px-2 text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-cs-local ${option.value === effortValue ? "bg-cs-selected font-medium text-cs-text" : "text-cs-muted hover:text-cs-text"}`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </Popover>
      ) : null}
    </>
  );
}
