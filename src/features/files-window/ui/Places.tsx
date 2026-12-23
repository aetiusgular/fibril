import { ShellIcon, type ShellIconName } from "../../chat-shell/ui/ShellIcon";
import type { ShellProject } from "../../chat-shell/ui/ChatSidebar";
import { isEqualOrInside } from "../../../shared/lib/paths";
import type { Place } from "../model/listing";
import { LOOKS, type Look } from "../model/looks";

/** Places that are no folder on the disk. */
export const RECENT = "recent:";
export const COMPUTER = "computer:";
export const isFolder = (spot: string) => spot !== RECENT && spot !== COMPUTER;

const ICONS: Record<Place["id"], ShellIconName> = { home: "home", desktop: "screen", documents: "file", downloads: "download", pictures: "image", music: "music", videos: "film", volume: "drive" };
type Row = { key: string; name: string; path: string; icon: ShellIconName; pin?: boolean };

/** The places in a look's own order: what stands first, what has a heading. */
export function placeGroups(look: Look, places: readonly Place[], projects: readonly ShellProject[], pinned: readonly string[], recents = true): { name: string | null; rows: Row[] }[] {
  const { words } = LOOKS[look];
  const of = (...ids: Place["id"][]): Row[] => ids.flatMap((id) => places.filter((place) => place.id === id).map((place) => ({ key: `${id}:${place.path}`, name: id === "home" ? (words.home ?? place.name) : place.name, path: place.path, icon: ICONS[id], pin: look === "windows" && id !== "home" && id !== "volume" })));
  const recent: Row[] = recents ? [{ key: RECENT, name: words.recent, path: RECENT, icon: "clock" }] : [];
  const own: Row[] = pinned.map((path) => ({ key: `pin:${path}`, name: path.split("/").filter(Boolean).pop() ?? path, path, icon: "folder", pin: look === "windows" }));
  const mine: Row[] = projects.map((project) => ({ key: `project:${project.path}`, name: project.name, path: project.path, icon: project.repo ? "repo" : "folder" }));
  const groups =
    look === "mac"
      ? [
          { name: words.places, rows: [...recent, ...of("desktop", "documents", "downloads"), ...own] },
          { name: "Fibril projects", rows: mine },
          { name: words.disks, rows: of("home", "volume") },
        ]
      : look === "windows"
        ? [
            { name: null, rows: [...of("home"), ...recent] },
            { name: null, rows: [...of("desktop", "downloads", "documents", "pictures"), ...own] },
            { name: "Fibril projects", rows: mine },
            { name: null, rows: [{ key: COMPUTER, name: words.computer, path: COMPUTER, icon: "screen" as const }] },
          ]
        : [
            { name: null, rows: [...of("home"), ...recent] },
            { name: null, rows: [...of("documents", "downloads", "music", "pictures", "videos"), ...own] },
            { name: "Fibril projects", rows: mine },
            { name: null, rows: of("volume") },
          ];
  return groups.filter((group) => group.rows.length > 0);
}

export function Places({ look, machine, places, projects, pinned, spot, onGo }: {
  look: Look; /** The machine these are on, when it is not this computer. */ machine?: string; places: readonly Place[]; projects: readonly ShellProject[]; pinned: readonly string[]; spot: string; onGo: (path: string) => void;
}) {
  const groups = placeGroups(look, places, projects, pinned, !machine);
  // The nearest place around the folder shown is the one marked.
  const rows = groups.flatMap((group) => group.rows);
  const here = rows.filter((row) => (isFolder(spot) ? isFolder(row.path) && isEqualOrInside(spot, row.path) : row.path === spot)).sort((a, b) => b.path.length - a.path.length)[0];
  return (
    <nav aria-label="Places" className={`cs-scroll min-h-0 flex-1 overflow-y-auto ${look === "windows" ? "divide-y divide-cs-line" : ""}`}>
      {machine ? <p data-places-machine className={`flex items-center gap-2.5 px-2.5 text-[13px] font-medium ${look === "ubuntu" ? "h-[34px]" : "h-7"}`}><ShellIcon name="machine" size={16} /><span className="min-w-0 truncate">{machine}</span></p> : null}
      {groups.map((group, index) => (
        <div key={group.name ?? index} className={look === "windows" ? "py-1.5 first:pt-0" : look === "ubuntu" && index ? "mt-1.5 border-t border-cs-line pt-1.5" : ""}>
          {group.name ? <p className={`px-2.5 pb-1 pt-2.5 text-cs-faint ${look === "mac" ? "text-[11px] font-semibold" : "text-xs"}`}>{group.name}</p> : null}
          {group.rows.map((row) => {
            const on = row.key === here?.key;
            return (
              <button
                key={row.key} type="button" data-place={row.name} title={isFolder(row.path) ? row.path : row.name} aria-current={on ? "location" : undefined} onClick={() => onGo(row.path)}
                className={`flex w-full cursor-default items-center gap-2.5 px-2.5 text-left text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-cs-local ${look === "ubuntu" ? "h-[34px] rounded-lg" : look === "windows" ? "h-7 rounded" : "h-7 rounded-[7px]"} ${on ? "bg-cs-selected" : "hover:bg-cs-selected/60"}`}
              >
                <ShellIcon name={row.icon} size={16} className={on ? "" : "text-cs-muted"} />
                <span className="min-w-0 flex-1 truncate">{row.name}</span>
                {row.pin ? <ShellIcon name="pin" size={11} className="text-cs-faint" /> : null}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
