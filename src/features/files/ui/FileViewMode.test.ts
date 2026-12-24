// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newEditorPane, newFileTab } from "../../workspace/model/layout";
import { FilePane } from "./FilePane";

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string) => {
    if (command === "read_text_file") return "# Title\n\nBody";
    if (command === "git_diff_files") return { files: [] };
    if (command === "git_file_diff")
      return {
        original: "# Title",
        current: "# Title\n\nBody",
        binary: false,
        tooLarge: false,
      };
    if (command === "stat_files") return [];
    throw new Error(`Unexpected command: ${command}`);
  }),
);
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke,
}));

describe("previewable file view mode", () => {
  let storage: Map<string, string>;
  let mounted: { root: Root; container: HTMLDivElement }[];

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    });
    invoke.mockClear();
    mounted = [];
  });

  afterEach(async () => {
    for (const { root, container } of mounted) {
      await act(async () => root.unmount());
      container.remove();
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function paneElement(
    pane: ReturnType<typeof newEditorPane>,
    path: string,
    options: { review?: boolean; line?: number },
  ) {
    return createElement(FilePane, {
      pane,
      focused: true,
      dirtyFileIds: new Set<string>(),
      fileErrorCounts: new Map<string, number>(),
      sessions: [],
      onFocus: () => {},
      onSelectFile: () => {},
      onCloseFile: () => {},
      onCloseOtherFiles: () => {},
      onDirtyChange: () => {},
      onErrorCountChange: () => {},
      onReorderFiles: () => {},
      onOpenFile: () => {},
      onUpdatePlan: () => {},
      onBuildPlan: () => {},
      editorNavigation:
        options.line === undefined
          ? null
          : { path, line: options.line, column: 1, token: 1 },
    });
  }

  async function open(
    path: string,
    options: { review?: boolean; line?: number } = {},
  ) {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    mounted.push({ root, container });
    const pane = newEditorPane(newFileTab(path, "/repo", options.review));
    await act(async () => root.render(paneElement(pane, path, options)));
    await vi.waitFor(
      async () => {
        await act(async () => {
          await vi.dynamicImportSettled();
        });
        expect(
          container.querySelector('[aria-label="View"]'),
        ).not.toBeNull();
      },
      { timeout: 5000 },
    );
    const tab = (label: string) =>
      [
        ...container.querySelectorAll<HTMLButtonElement>(
          '[aria-label="View"] [role="tab"]',
        ),
      ].find((button) => button.textContent === label)!;
    return {
      selected: () =>
        container.querySelector(
          '[aria-label="View"] [role="tab"][aria-selected="true"]',
        )?.textContent,
      text: () => container.textContent,
      choose: (label: string) =>
        act(async () => tab(label).click()),
      rerender: () =>
        act(async () => root.render(paneElement(pane, path, options))),
    };
  }

  it("opens a new Markdown file in the view chosen last", async () => {
    const first = await open("/repo/first.md");
    expect(first.selected()).toBe("Rich");
    await first.choose("Source");

    const next = await open("/repo/next.md");
    expect(next.selected()).toBe("Source");
  });

  it("remembers drawings apart from Markdown", async () => {
    const page = await open("/repo/drawing.svg");
    expect(page.selected()).toBe("Preview");
    await page.choose("Source");
    expect((await open("/repo/other.svg")).selected()).toBe("Source");
    expect((await open("/repo/notes.md")).selected()).toBe("Rich");
  });

  it("opens a review with its changes and leaves the file default alone", async () => {
    const file = await open("/repo/notes.md");
    await file.choose("Preview");
    const review = await open("/repo/changed.md", { review: true });
    expect(review.selected()).toBe("Source");
    expect(review.text()).toContain("+3");

    const next = await open("/repo/later.md");
    expect(next.selected()).toBe("Preview");
  });

  it("leaves files that are already open in their current view", async () => {
    const open1 = await open("/repo/left.md");
    const open2 = await open("/repo/right.md");
    await open1.choose("Source");

    await open2.rerender();
    expect(open2.selected()).toBe("Rich");
  });

  it("opens in the view saved by an earlier run", async () => {
    storage.set("fibril.markdownView", "preview");
    storage.set("fibril.fileViewMode", "source");
    expect((await open("/repo/restarted.md")).selected()).toBe("Preview");
    expect((await open("/repo/restarted.svg")).selected()).toBe("Source");
  });

  it.each(["md", "svg"])("keeps the last choice for this run when storage rejects it (%s)", async (kind) => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
    });
    const file = await open(`/repo/unsaved.${kind}`);
    const before = file.selected()!;
    await file.choose("Source");

    const next = await open(`/repo/unsaved-next.${kind}`);
    expect(next.selected()).toBe("Source");
    // The in-memory choice lasts for the module; leave it at the default.
    await next.choose(before);
  });

  it("does not change the file default when navigation opens the source", async () => {
    const linked = await open("/repo/linked.md", { line: 1 });
    await vi.waitFor(() => expect(linked.selected()).toBe("Source"));

    const next = await open("/repo/unlinked.md");
    expect(next.selected()).toBe("Rich");
  });
});
