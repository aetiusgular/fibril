import { captureReaderAnchor, readerAnchorTop } from "./readerAnchor";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  SessionPane,
  type SessionPaneProps,
} from "../../src/features/sessions/ui/SessionPane";
import { ShellContext, type ShellContextValue } from "../../src/features/chat-shell/ui/ShellContext";
import {
  TranscriptPool,
  TranscriptPoolOutlet,
} from "../../src/features/sessions/ui/TranscriptPool";
import type { Block, Session } from "../../src/features/sessions/model/session";
import {
  saveTranscriptAnchor,
  saveTranscriptLayout,
} from "../../src/features/settings/model/appearance";
import "../../src/styles/index.css";

// Use the actual composer, review card and transcript. Only native IPC is fake.
Object.assign(window, {
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback: () => 0,
    invoke: async (command: string) => {
      if (command === "plugin:event|listen") return 0;
      if (command === "plugin:event|unlisten") return;
      if (command === "control_load") return null;
      if (command === "session_checkpoint_status") return { files: [] };
      throw new Error(`Unexpected fixture command: ${command}`);
    },
  },
});
saveTranscriptAnchor(true);
saveTranscriptLayout("chat");
const noop = () => {};
/** What the pane asked for, for a test to read. */
const asked: unknown[][] = [];
const did = (name: string) => (_: string, ...rest: unknown[]) => void asked.push([name, ...rest]);
const callbacks = {
  onFocus: noop,
  onClose: noop,
  onCwdChange: noop,
  onBranchChange: noop,
  onWorkspaceModeChange: noop,
  onWorktreeBaseChange: noop,
  onModelChange: noop,
  onModelSettingsChange: noop,
  onRuntimeModeChange: noop,
  onSubmit: noop,
  onSaveDraft: noop,
  onRemoveDraft: noop,
  onStop: noop,
  onCompactContext: () => false,
  onPlaceSessionInFolder: noop,
  onDeleteQueuedMessage: did("discard"),
  onEditQueuedMessage: did("edit"),
  onQueuedMessageEditingChange: did("editing"),
  onSteerQueuedMessage: did("now"),
  onResumeQueue: did("resume"),
  onUsageLimitResume: noop,
  onUsageLimitResumeAtReset: noop,
  onUsageLimitDismiss: noop,
  onApproval: noop,
  onQuestionReply: noop,
  onOpenFile: noop,
  onOpenDiff: noop,
  onOpenPlan: noop,
  onBuildPlan: noop,
  onNewTerminal: noop,
} satisfies Partial<SessionPaneProps>;

/** The window that shows its steps as cards. */
const chatWindow = {
  projects: [], chats: [], projectOf: () => null, stateOf: () => "idle",
  showCommand: noop, stop: noop,
} as unknown as ShellContextValue;

function Fixture() {
  const [pool] = useState(() => new TranscriptPool());
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [busy, setBusy] = useState(true);
  const [shell, setShell] = useState(false);
  const [more, setMore] = useState<Partial<Session>>({});
  useEffect(() => {
    Object.assign(window, {
      captureReaderAnchor,
      readerAnchorTop,
      asked,
      setSession: setMore,
      showInShell: () => setShell(true),
      setReplayBlocks: (blocks: Block[], busy: boolean) => {
        setBlocks(blocks);
        setBusy(busy);
      },
    });
  }, []);
  return (
    <ShellContext.Provider value={shell ? chatWindow : null}>
      <SessionPane
        {...callbacks}
        session={{
          id: "replay",
          title: "Replay",
          cwd: "/repo",
          harness: "claude",
          model: "claude:opus",
          modelSettings: {},
          runtimeMode: "supervised",
          blocks,
          busy,
          ...more,
        }}
        visible
        focused
        composerFocused
        inSplit={false}
        recents={[]}
        transcriptPool={pool}
      />
      <TranscriptPoolOutlet pool={pool} />
    </ShellContext.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
