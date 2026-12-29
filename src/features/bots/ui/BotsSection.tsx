import { useMemo, useState } from "react";
import { projectKey } from "../../../shared/lib/paths";
import type { ChatState } from "../../chat-shell/model/chatGroups";
import { HeadButton, OnMachine } from "../../chat-shell/ui/ChatSidebar";
import { StateDot } from "../../chat-shell/ui/StateDot";
import { parseRemotePath } from "../../connections/model/remoteProjects";
import { ExplorerMenu } from "../../files/ui/ExplorerMenu";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import { useBots, type Bot } from "../model/bots";
import { BotMark } from "./BotMark";

export type BotActions = {
  onNew: () => void;
  /** Opens a bot's chat, or the one of its chats that waits for an answer. */
  onOpen: (bot: Bot, chatId?: string) => void;
  onPage: (bot: Bot) => void;
  onEdit: (bot: Bot) => void;
  onStartOver: (bot: Bot) => void;
  onRemove: (bot: Bot) => void;
};
const RANK: ChatState[] = ["needs", "failed", "working", "done"];

/** The bots in the sidebar. Their chats stand here and not among the others. */
export function BotsSection({ chats, stateOf, openKey, activeChatId, onNew, onOpen, onPage, onEdit, onStartOver, onRemove }: BotActions & {
  chats: readonly SessionSummary[]; stateOf: (id: string) => ChatState; openKey?: string; activeChatId?: string;
}) {
  const bots = useBots();
  const [menu, setMenu] = useState<{ bot: Bot; x: number; y: number } | null>(null);
  const chatsOf = useMemo(() => {
    const homes = new Map(bots.map((bot) => [projectKey(bot.home), bot.id]));
    const found = new Map<string, string[]>();
    for (const chat of chats) {
      const id = chat.archived ? undefined : homes.get(projectKey(chat.cwd));
      if (id) found.set(id, [...(found.get(id) ?? []), chat.id]);
    }
    return found;
  }, [bots, chats]);
  return (
    <section aria-label="Bots" className="flex flex-col gap-px px-2 pt-[18px]">
      <div className="flex h-6 items-center pl-2.5 pr-1.5">
        <h2 className="flex-1 text-xs font-medium text-cs-faint">Bots</h2>
        <HeadButton icon="plus" size={14} label="New bot" onClick={onNew} />
      </div>
      {bots.map((bot) => {
        const ids = [...new Set([...(bot.chatId ? [bot.chatId] : []), ...(chatsOf.get(bot.id) ?? [])])];
        const state = RANK.find((state) => ids.some((id) => stateOf(id) === state)) ?? "idle";
        const place = parseRemotePath(bot.home)?.environmentId;
        const on = openKey === projectKey(bot.home) || (!!activeChatId && ids.includes(activeChatId));
        return (
          <button
            key={bot.id} type="button" data-bot-row={bot.name} aria-current={on ? "page" : undefined}
            onClick={() => onOpen(bot, state === "needs" ? ids.find((id) => stateOf(id) === "needs") : undefined)}
            onContextMenu={(event) => { event.preventDefault(); setMenu({ bot, x: event.clientX, y: event.clientY }); }}
            className={`flex h-[30px] w-full shrink-0 cursor-default items-center gap-2.5 rounded-[7px] px-2.5 text-left text-[13px] leading-[18px] outline-none focus-visible:ring-1 focus-visible:ring-cs-local ${on ? "bg-cs-selected font-medium text-cs-text" : "text-cs-text/85 hover:bg-cs-selected/55"}`}
          >
            <BotMark name={bot.name} color={bot.color} />
            <span className="min-w-0 flex-1 truncate">{bot.name}</span>
            {place ? <OnMachine machine={place} /> : null}
            {state === "idle" ? null : <StateDot state={state} />}
          </button>
        );
      })}
      {bots.length ? null : <p className="px-2.5 py-1 text-xs leading-[18px] text-cs-faint">An agent with a job of its own.</p>}
      {menu ? (
        <ExplorerMenu
          x={menu.x} y={menu.y} width={220} ariaLabel={`${menu.bot.name} actions`} onClose={() => setMenu(null)}
          items={[
            { kind: "item", id: "open", label: "Open its chat" },
            { kind: "item", id: "page", label: "Instructions and schedule" },
            { kind: "item", id: "edit", label: "Name and color…" },
            { kind: "item", id: "over", label: "Start a new chat with it" },
            { kind: "sep" },
            { kind: "item", id: "remove", label: "Remove bot…", danger: true },
          ]}
          onPick={(id) => {
            const { bot } = menu;
            setMenu(null);
            if (id === "open") onOpen(bot);
            else if (id === "page") onPage(bot);
            else if (id === "edit") onEdit(bot);
            else if (id === "over") onStartOver(bot);
            else if (id === "remove") onRemove(bot);
          }}
        />
      ) : null}
    </section>
  );
}
