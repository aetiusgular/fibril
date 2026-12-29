import { createContext, useContext, type ReactNode } from "react";
import { botAt } from "../../bots/model/bots";
import { ShellIcon, type ShellIconName } from "./ShellIcon";
import { useShell } from "./ShellContext";

/** On a project's own page the title is already there: only the chat box shows. Holds that project's name. */
export const StartScreenBare = createContext<string | null>(null);

/** Around the chat box of a chat nobody has used: it says there what its program still needs. */
export const InStartScreen = createContext(false);

/** A chat nobody has used yet: what it works in, then the chat box. */
export function StartScreen({ cwd, sessionId, composer }: { cwd: string; sessionId: string; composer: ReactNode }) {
  const shell = useShell()!;
  const project = shell.projectOf(cwd);
  const bot = botAt(cwd);
  const bare = useContext(StartScreenBare);
  const openPlace = () => document.querySelector<HTMLElement>(`[data-start-screen="${CSS.escape(sessionId)}"] [data-place-project]`)?.click();
  if (bare !== null) return <div data-start-screen={sessionId} className="@container"><InStartScreen.Provider value>{composer}</InStartScreen.Provider></div>;
  // In a low pane the title goes, so that the whole chat box is in view.
  return (
    <div data-start-screen={sessionId} className="@container-size cs-scroll relative flex h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-1.5 pb-1.5 pt-6 [@container(max-height:250px)]:pt-1.5">
        <div aria-hidden className="flex-[4_1_0px]" />
        <h1 className="mb-6 shrink-0 truncate [@container(max-height:250px)]:hidden px-1 text-[26px] font-medium leading-8 tracking-[-0.015em] text-cs-text" title={project?.path}>
          {bot ? `What should ${bot.name} do?` : project ? `New chat in ${project.name}` : "What are we working on?"}
        </h1>
        <div className="w-full shrink-0"><InStartScreen.Provider value>{composer}</InStartScreen.Provider></div>
        <div className="flex-[5_1_0px] pt-6 [@container(max-height:250px)]:pt-0">
          {project ? null : (
            <div className="grid grid-cols-3 gap-7 @max-xl:grid-cols-1 @max-xl:gap-3">
              <Choice icon="chat" title="Just chat" text="No folder, no repo. Files it makes are kept with the chat." on />
              <Choice icon="folder" title="Work in a folder" text="Any folder. No git needed." onClick={shell.addProject} />
              <Choice icon="repo" title="Work in a project" text="Brings its instructions, files and branch." onClick={openPlace} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Choice({ icon, title, text, on = false, onClick }: { icon: ShellIconName; title: string; text: string; on?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <span className="flex items-center gap-2 text-[13px] font-medium leading-5 text-cs-text">
        <ShellIcon name={icon} size={15} />
        {title}
      </span>
      <span className="mt-1 block text-[13px] leading-[19px] text-cs-muted">{text}</span>
    </>
  );
  const look = `border-t-2 pt-2.5 text-left ${on ? "border-cs-faint" : "border-cs-line"}`;
  return onClick ? (
    <button type="button" onClick={onClick} className={`${look} cursor-default outline-none transition-colors hover:border-cs-faint focus-visible:border-cs-local`}>
      {body}
    </button>
  ) : (
    <div aria-current className={look}>{body}</div>
  );
}
