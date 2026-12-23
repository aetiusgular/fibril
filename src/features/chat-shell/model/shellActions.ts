import type { Action } from "../../files/ui/FilePicker";

/** Commands of the palette in the chat layout: what the sidebar has no row for. */
export const SHELL_ACTIONS: readonly Action[] = [
  { id: "split-right", label: "New chat in a pane to the right" },
  { id: "split-down", label: "New chat in a pane below" },
  { id: "terminal", label: "Show or hide the terminal" },
  { id: "inbox", label: "Open Inbox: issues and pull requests" },
  { id: "notes", label: "Open Notes" },
  { id: "mono", label: "New mono: one chat over several projects" },
];
