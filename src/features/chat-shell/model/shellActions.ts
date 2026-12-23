import type { Action } from "../../files/ui/FilePicker";

/** Commands of the palette in the chat layout: what the sidebar has no row for. */
export const SHELL_ACTIONS: readonly Action[] = [
  { id: "split-right", label: "New chat in a pane to the right" },
  { id: "split-down", label: "New chat in a pane below" },
  { id: "new-browser", label: "New browser tab" },
  { id: "new-terminal", label: "New terminal tab" },
  { id: "new-markdown", label: "New Markdown file" },
  { id: "new-emulator", label: "New mobile emulator" },
  { id: "terminal", label: "Show or hide the terminal" },
  { id: "files", label: "Browse files" },
  { id: "changed-files", label: "Browse the changed files of this project" },
  { id: "inbox", label: "Open Inbox: issues and pull requests" },
  { id: "notes", label: "Open Notes" },
];
