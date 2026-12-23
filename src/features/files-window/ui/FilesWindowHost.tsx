import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { setDialogHost, systemOpen, systemSave } from "../../../platform/tauri/dialogs";
import type { ShellProject } from "../../chat-shell/ui/ChatSidebar";
import { loadSystemChooser } from "../model/looks";
import { onBrowseFiles, type FilesActions, type FilesRequest } from "../model/request";
import { FilesWindow } from "./FilesWindow";

type Asked = { key: number; request: FilesRequest; done: (paths: string[] | null) => void };

/** Answers every place in the app that asks for a file, a folder or where to save. */
export function FilesWindowHost({ projects, actions }: { projects: readonly ShellProject[]; actions: FilesActions }) {
  const now = useRef<Asked | null>(null);
  const count = useRef(0);
  const [asked, setAsked] = useState<Asked | null>(null);
  const put = useCallback((next: Asked | null) => {
    now.current = next;
    setAsked(next);
  }, []);
  const ask = useCallback((request: FilesRequest) => new Promise<string[] | null>((done) => {
    now.current?.done(null);
    put({ key: ++count.current, request, done });
  }), [put]);
  const answer = useCallback((paths: string[] | null) => {
    const before = now.current;
    put(null);
    before?.done(paths);
  }, [put]);
  useEffect(() => {
    const stop = setDialogHost({
      open: (options) => (loadSystemChooser() && !options.machine ? undefined : ask({ kind: "open", options }).then((paths) => (options.multiple ? paths : (paths?.[0] ?? null)))),
      save: (options) => (loadSystemChooser() ? undefined : ask({ kind: "save", options }).then((paths) => paths?.[0] ?? null)),
    });
    const off = onBrowseFiles((request) => void ask(request));
    return () => {
      stop();
      off();
      now.current?.done(null);
      now.current = null;
    };
  }, [ask]);
  // The Mac's menu bar has "New Window" on the keys that make a folder here.
  const open = asked !== null;
  useEffect(() => { void invoke("files_window_open", { open }).catch(() => undefined); }, [open]);
  if (!asked) return null;
  const { request } = asked;
  const bySystem = async () => {
    const before = now.current;
    put(null);
    const found = await (request.kind === "save" ? systemSave(request.options) : request.kind === "open" ? systemOpen(request.options) : Promise.resolve(null)).catch(() => null);
    before?.done(found === null ? null : Array.isArray(found) ? found : [found]);
  };
  return <FilesWindow key={asked.key} request={request} projects={projects} actions={actions} onAnswer={answer} onSystem={request.kind === "browse" || (request.kind === "open" && request.options.machine) ? undefined : () => void bySystem()} />;
}
