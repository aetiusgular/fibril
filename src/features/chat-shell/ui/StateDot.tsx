import type { ChatState } from "../model/chatGroups";

const LABEL: Record<ChatState, string> = {
  needs: "needs you",
  failed: "stopped with an error",
  working: "working",
  done: "finished, not seen yet",
  idle: "",
};
export const stateLabel = (state: ChatState) => LABEL[state];

/** Amber needs you, red stopped, a ring is working, green finished unseen, a faint ring is at rest. */
export function StateDot({ state }: { state: ChatState }) {
  const fill = { needs: "bg-cs-wait", failed: "bg-cs-bad", done: "bg-cs-ok", working: "", idle: "" }[state];
  return (
    <span
      data-state-dot={state}
      role={state === "idle" ? undefined : "img"}
      aria-label={LABEL[state] || undefined}
      title={LABEL[state] || undefined}
      className={`size-[7px] shrink-0 rounded-full ${fill} ${
        state === "working"
          ? "cs-working-dot border-[1.5px] border-cs-text"
          : state === "idle"
            ? "border-[1.5px] border-cs-faint opacity-60"
            : ""
      }`}
    />
  );
}
