import { calls, noTrash } from "./files-window.disk";
import { createRoot } from "react-dom/client";
import type { ShellProject } from "../../src/features/chat-shell/ui/ChatSidebar";
import { browseFiles, filesTook } from "../../src/features/files-window/model/request";
import { FilesWindowHost } from "../../src/features/files-window/ui/FilesWindowHost";
import { open, save } from "../../src/platform/tauri/dialogs";
import "../../src/styles/index.css";

const params = new URLSearchParams(location.search);
const look = params.get("look");
if (look) localStorage.setItem("fibril.filesLook", look);
if (params.has("system")) localStorage.setItem("fibril.filesSystemChooser", "1");
if (params.has("light")) document.documentElement.classList.add("theme-light");

const done: unknown[] = [];
const say = (value: unknown) => { done.push(value); };
const project = (path: string, name: string, repo: boolean): ShellProject => ({ path, key: path, name, color: "#8a8", repo });
const projects = [project("/home/ada/Projects/unit-kit", "Unit kit", true)];
const behind: string[] = [];
window.addEventListener("keydown", (event) => behind.push(event.key), true);

const asks = {
  browse: () => browseFiles(),
  here: () => browseFiles("/home/ada/Projects/unit-kit"),
  changed: () => browseFiles("/home/ada/Projects/unit-kit", true),
  folder: () => void open({ directory: true, multiple: false, title: "Choose a folder", forProject: true, defaultPath: "/home/ada/Projects" }).then(say),
  files: () => void open({ directory: false, multiple: true, title: "Attach files", action: "Attach", defaultPath: "/home/ada/Projects/unit-kit" }).then(say),
  picture: () => void open({ directory: false, multiple: false, title: "Choose project logo", defaultPath: "/home/ada/Projects/unit-kit", filters: [{ name: "Images", extensions: ["png", "jpg"] }] }).then(say),
  savePicture: () => void save({ title: "Save picture", defaultPath: "/home/ada/Projects/notes/home.png", filters: [{ name: "PNG", extensions: ["png"] }], picture: "/home/ada/Projects/unit-kit/chart.png" }).then(say),
  save: () => void save({ title: "Export conversation", defaultPath: "/home/ada/Projects/notes/Unit kit.md", filters: [{ name: "Markdown", extensions: ["md"] }] }).then(say),
};
Object.assign(window, { __files: { calls, done, noTrash, behind, filesTook, asks } });

createRoot(document.getElementById("root")!).render(
  <div className="flex gap-2 p-4 text-cs-text">
    {Object.entries(asks).map(([name, run]) => <button key={name} type="button" onClick={run} className="rounded border border-cs-line px-2">{name}</button>)}
    <textarea aria-label="Behind" className="border border-cs-line bg-transparent" />
    <FilesWindowHost
      projects={projects}
      actions={{
        startFolder: () => undefined,
        openFile: (path) => say({ openFile: path }),
        openChange: (path, root) => say({ openChange: path, root }),
        addToChat: (entries) => say({ addToChat: entries.map((entry) => entry.path) }),
        openProject: (path) => say({ openProject: path }),
        editedBy: async () => ({ chats: new Map([["/home/ada/Projects/unit-kit/src/units.py", "Precise feet"]]), all: true }),
      }}
    />
  </div>,
);
