import { createRoot } from "react-dom/client";
import { WorkTrail } from "../../src/features/chat-shell/ui/WorkTrail";
import type { Block } from "../../src/features/sessions/model/session";
import { ApprovalRulesContext } from "../../src/features/tool-access/ui/approvalRules";
import "../../src/styles/index.css";

// One command that waits for a yes, in a pane as wide as `?width=`.
const query = new URLSearchParams(location.search);
const width = Number(query.get("width") ?? 345);
const command = query.get("command") ?? "python3 tests/test_gate.py";
const lines = Number(query.get("lines") ?? 0);
const blocks: Block[] = lines ? [
  {
    id: "w", role: "tool", text: "Write docs/page.html",
    tool: {
      callId: "w", title: "Write docs/page.html", kind: "edit", status: "pending",
      preview: { kind: "write", path: "/r/docs/page.html", contentOnly: true, lines: Array.from({ length: lines }, (_, line) => ({ kind: "context" as const, text: `line ${line + 1} ${"wide ".repeat(line === 3 ? 40 : 1)}` })) },
    },
    approval: { requestId: 1 },
  },
] : [
  {
    id: "c", role: "tool", text: command,
    tool: { callId: "c", title: command, kind: "execute", command, status: "pending" },
    approval: { requestId: 1, tool: { key: query.get("key") ?? "bash", label: "Bash" } },
  },
];
// The chat layout's own fonts, so the card is as wide here as in the app.
document.documentElement.classList.add("layout-chat");
document.documentElement.style.letterSpacing = `${Number(query.get("space") ?? 0)}px`;
createRoot(document.getElementById("root")!).render(
  <ApprovalRulesContext.Provider value={{ applies: () => true, remember: () => undefined }}>
    <div style={{ width }}>
      <WorkTrail blocks={blocks} done={false} cwd="/r" harness={(query.get("harness") ?? "pi") as "pi"} onApproval={() => undefined} renderStep={() => null} renderQuestion={() => null} renderText={() => null} />
    </div>
  </ApprovalRulesContext.Provider>,
);
