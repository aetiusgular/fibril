import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IS_LINUX, IS_MAC } from "../../../platform/tauri/platform";
import { LAYER } from "../../../shared/lib/layers";
import { fuzzyMatch } from "../../../shared/lib/fuzzy";
import { InDialog } from "../../../shared/ui/Popover";
import { SETTINGS_INDEX, SETTINGS_SECTIONS, type SettingsSectionId } from "../../settings/model/settings";
import { ShellIcon, type ShellIconName } from "./ShellIcon";
import { HeadButton } from "./ChatSidebar";

type Page = { id: string; label: string; icon: ShellIconName; sections: SettingsSectionId[]; /** Its own page draws its tabs and the way to the full ones. */ bare?: true };
/** Opens the full page for a section, from one of the window's own pages. */
const OpenFull = createContext<(section: SettingsSectionId) => void>(() => undefined);
export const useOpenFullSettings = () => useContext(OpenFull);
/** Nine pages. Everything else is under Advanced, and search finds all of it. */
export const SETTINGS_PAGES: Page[] = [
  { id: "general", label: "General", icon: "gear", sections: ["general"] },
  { id: "harnesses", label: "Harnesses", icon: "chip", sections: ["providers", "models"], bare: true },
  { id: "machines", label: "Machines", icon: "machine", sections: ["connections"], bare: true },
  { id: "usage", label: "Usage", icon: "gauge", sections: ["telemetry"] },
  { id: "plugins", label: "Plugins", icon: "plug", sections: ["connectors", "skills", "plugins", "mcp"], bare: true },
  { id: "capabilities", label: "Capabilities", icon: "spark", sections: ["chat", "memory", "instructions", "voice"] },
  { id: "appearance", label: "Appearance", icon: "eye", sections: ["appearance"] },
  { id: "notifications", label: "Notifications", icon: "bell", sections: ["inbox"] },
  {
    id: "advanced", label: "Advanced", icon: "more",
    // Nothing in this window leads to a mono, so their page stays out.
    sections: ["keybindings", "environment", "worktrees", "archive", "activity"],
  },
];
export const settingsPageOf = (section: SettingsSectionId) =>
  SETTINGS_PAGES.find((page) => page.sections.includes(section)) ?? SETTINGS_PAGES[SETTINGS_PAGES.length - 1];

/** Rows on the window's own pages, with other words for them. Rows of the full pages are in SETTINGS_INDEX. */
export const OWN_SETTINGS: [SettingsSectionId, string, string][] = [
  ["general", "A message sent while the agent works", "follow up queue wait steer"],
  ["general", "Spelling and autocorrect", "typing composer"],
  ["general", "Format files on save", "prettier editor"],
  ["general", "Browser tabs search with", "google engine address"],
  ["general", "Files window looks like", "finder explorer mac windows ubuntu"],
  ["general", "Choose files in the system's own window", "dialog open save"],
  ["general", "Notes", "notebook"],
  ["appearance", "Theme", "dark light system mode"],
  ["appearance", "Background", "color hex"],
  ["appearance", "Opacity", "transparent see-through glass window"],
  ...(IS_MAC ? [["appearance", "Blur behind the window", "glass transparent"] as [SettingsSectionId, string, string]] : []),
  ["appearance", "Chat text size", "font bigger smaller"],
  ["appearance", "Fonts", "typeface code terminal"],
  ["appearance", "Chat width", "wide narrow"],
  ["appearance", "Finished work", "folded steps commands"],
  ["appearance", "Project colors", "line tabs"],
  ["chat", "Run commands", "permission approval ask never full access"],
  ["chat", "Artifacts", "pages sheets"],
  ["chat", "Visuals in replies", "charts diagrams mermaid"],
  ["chat", "Web search", "exa internet"],
  ["chat", "Browser", "pages sites agent"],
  ...(IS_MAC || IS_LINUX ? [["chat", "Computer use", "apps screen control"], ["chat", "Show the app while an agent uses it", "live picture feed computer use watch"]] as [SettingsSectionId, string, string][] : []),
  ["chat", "Project memory", "remember"],
  ["chat", "Search past chats", "history"],
  ["inbox", "A chat needs me", "alert notification approval"],
  ["inbox", "A chat finishes", "alert notification done"],
  ["inbox", "A scheduled task fails", "alert notification"],
  ["inbox", "A usage limit is close", "alert notification"],
  ["inbox", "Sound", "mute ding"],
  ["inbox", "Phone, through ntfy", "mobile push"],
  ["inbox", "Quiet hours", "do not disturb night"],
];
type Hit = { id: SettingsSectionId; label: string; page: Page; score: number; /** On one of the window's own pages. */ row?: string; /** On the full page. */ anchor?: string };

/** Settings as a window over whatever you were doing, which stays as it was. */
export function SettingsWindow({ section, own, onSelect, onClose, children }: {
  section: SettingsSectionId;
  /** The window's own page for a section. The full one stays a click away. */
  own?: Partial<Record<SettingsSectionId, ReactNode>>;
  onSelect: (section: SettingsSectionId, anchor?: string) => void; onClose: () => void; children: ReactNode;
}) {
  const [full, setFull] = useState<SettingsSectionId | null>(null);
  const page_ = own?.[section];
  const showOwn = !!page_ && full !== section;
  const openFull = (id: SettingsSectionId) => { setFull(id); if (id !== section) onSelect(id); };
  const panel = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const page = settingsPageOf(section);
  const labelOf = (id: SettingsSectionId) => SETTINGS_SECTIONS.find((entry) => entry.id === id)?.label ?? id;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => before?.focus?.();
  }, []);
  const hits = useMemo((): Hit[] | null => {
    const text = query.trim();
    if (!text) return null;
    return SETTINGS_PAGES.flatMap((entry) =>
      entry.sections.flatMap((id) => {
        const match = fuzzyMatch(text, labelOf(id)) ?? fuzzyMatch(text, entry.label);
        return match ? [{ id, label: labelOf(id), page: entry, score: match.score }] : [];
      }),
    ).concat(settingHits(text)).sort((a, b) => b.score - a.score).slice(0, 14);
  }, [query]);
  // The row a search led to, until the next choice.
  const [row, setRow] = useState<string | undefined>();
  const go = (hit: Hit) => {
    setRow(hit.row);
    setFull(hit.anchor ? hit.id : null);
    onSelect(hit.id, hit.anchor);
  };
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const found = row ? [...(body.current?.querySelectorAll<HTMLElement>("[data-setting]") ?? [])].find((entry) => entry.dataset.setting === row) : undefined;
    if (!found) return;
    found.setAttribute("data-found", "");
    found.scrollIntoView?.({ block: "center" });
    return () => found.removeAttribute("data-found");
  }, [row, section, showOwn]);
  // A control that had the focus can go away, and then keys land on the page.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.activeElement && document.activeElement !== document.body) return;
      event.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return createPortal(
    <InDialog.Provider value={true}>
      <div
        data-settings-window
        className="fixed inset-0 grid place-items-center bg-black/55 p-6"
        style={{ zIndex: LAYER.dialog }}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          ref={panel}
          role="dialog" aria-modal="true" aria-label="Settings" tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.defaultPrevented) {
              event.stopPropagation();
              onClose();
            }
          }}
          className="flex h-[min(780px,100%)] w-[min(1040px,100%)] overflow-hidden rounded-[14px] border border-cs-line bg-cs-canvas text-cs-text shadow-[0_24px_80px_#000000a6] outline-none"
        >
          <nav aria-label="Settings pages" className="flex w-[216px] shrink-0 flex-col border-r border-cs-line bg-cs-side px-2.5 py-4">
            <label className="mb-3.5 flex h-8 shrink-0 items-center gap-2 rounded-[7px] bg-cs-raised px-2.5 text-cs-faint">
              <ShellIcon name="search" size={14} />
              <input
                value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search settings" aria-label="Search settings"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && hits?.[0]) go(hits[0]);
                }}
                className="min-w-0 flex-1 bg-transparent text-[13px] text-cs-text outline-none placeholder:text-cs-faint"
              />
            </label>
            <div className="cs-scroll flex min-h-0 flex-1 flex-col gap-px overflow-y-auto">
              {hits
                ? hits.map((hit) => (
                    <NavButton key={`${hit.id}:${hit.row ?? hit.anchor ?? ""}`} icon={hit.page.icon} label={hit.label} note={hit.row || hit.anchor ? hit.page.label : undefined} on={hit.id === section && hit.row === row && !hit.anchor} onClick={() => go(hit)} />
                  ))
                : SETTINGS_PAGES.map((entry) => (
                    <NavButton
                      key={entry.id} icon={entry.icon} label={entry.label} on={entry === page}
                      onClick={() => { setRow(undefined); if (entry !== page) onSelect(entry.sections[0]); }}
                    />
                  ))}
              {hits?.length === 0 ? <p className="px-2.5 py-2 text-[13px] text-cs-muted">No setting matches.</p> : null}
            </div>
          </nav>
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="flex shrink-0 items-center px-10 pb-2 pt-6">
              <h1 className="flex-1 text-xl font-semibold tracking-[-0.01em]">{page.label}</h1>
              <HeadButton icon="x" label="Close settings" size={18} onClick={onClose} />
            </header>
            {page.sections.length > 1 && !(showOwn && page.bare) ? (
              <div role="tablist" aria-label={page.label} className="mx-10 flex shrink-0 gap-5 overflow-x-auto border-b border-cs-line scrollbar-none">
                {page.sections.map((id) => (
                  <button
                    key={id} type="button" role="tab" aria-selected={id === section} onClick={() => onSelect(id)}
                    className={`-mb-px shrink-0 cursor-default border-b-2 py-2 text-[13px] outline-none focus-visible:text-cs-local ${
                      id === section ? "border-cs-text font-medium text-cs-text" : "border-transparent text-cs-muted hover:text-cs-text"
                    }`}
                  >
                    {own?.[id] && !page.bare ? page.label : labelOf(id)}
                  </button>
                ))}
              </div>
            ) : null}
            {showOwn ? (
              <div ref={body} data-settings-own={section} className="cs-scroll min-h-0 flex-1 overflow-y-auto px-10 pb-6 pt-2">
                <OpenFull.Provider value={openFull}>{page_}</OpenFull.Provider>
                {page.bare ? null : <button type="button" onClick={() => setFull(section)} className="mt-2 flex h-9 w-full cursor-default items-center gap-1.5 border-t border-cs-line text-left text-[13px] text-cs-faint outline-none hover:text-cs-text focus-visible:underline">
                  More {labelOf(section).toLowerCase()} settings <ShellIcon name="right" size={11} />
                </button>}
              </div>
            ) : (
              <div data-settings-body className="cs-settings-body flex min-h-0 flex-1 flex-col">
                {page_ ? <button type="button" onClick={() => setFull(null)} className="mx-10 mt-1 flex h-8 cursor-default items-center gap-1.5 text-[13px] text-cs-faint outline-none hover:text-cs-text focus-visible:underline"><ShellIcon name="back" size={11} /> Back</button> : null}
                {children}
              </div>
            )}
          </div>
        </div>
      </div>
    </InDialog.Provider>,
    document.body,
  );
}

/** Settings whose name or other words fit. A name counts for more. */
function settingHits(text: string): Hit[] {
  const all = [
    ...OWN_SETTINGS.map(([id, label, words]) => ({ id, label, words, row: label, anchor: undefined })),
    ...SETTINGS_INDEX.map(({ id, section, label, keywords }) => ({ id: section, label, words: keywords ?? "", row: undefined, anchor: id })),
  ];
  const words = text.toLowerCase().split(/\s+/);
  return all.flatMap(({ words: other, ...entry }) => {
    const page = SETTINGS_PAGES.find(({ sections }) => sections.includes(entry.id));
    if (!page) return [];
    const name = fuzzyMatch(text, entry.label);
    if (name) return [{ ...entry, page, score: name.score }];
    const known = other.split(" ");
    return words.every((word) => word.length > 2 && known.some((term) => term.startsWith(word))) ? [{ ...entry, page, score: 0 }] : [];
  });
}

function NavButton({ icon, label, note, on, onClick }: { icon: ShellIconName; label: string; note?: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button" aria-current={on ? "page" : undefined} onClick={onClick}
      className={`flex h-8 shrink-0 cursor-default items-center gap-2.5 rounded-[7px] px-2.5 text-left text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-cs-local ${
        on ? "bg-cs-selected font-medium text-cs-text" : "text-cs-text/85 hover:bg-cs-selected/55"
      }`}
    >
      <ShellIcon name={icon} className={on ? "" : "text-cs-muted"} />
      <span className="min-w-0 truncate">{label}</span>
      {note ? <span className="ml-auto shrink-0 text-xs text-cs-faint">{note}</span> : null}
    </button>
  );
}
