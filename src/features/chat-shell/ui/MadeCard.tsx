import type { Artifact, ArtifactCard } from "../../artifacts/artifacts";
import type { DocumentFile } from "../../file-cards/model/documentFiles";
import { artifactName, kindLabel, useVersions, versionAt } from "../model/artifacts";
import { ShellIcon } from "./ShellIcon";

const look = "flex h-[66px] w-full max-w-[460px] cursor-default items-center gap-3 rounded-[10px] border border-cs-line bg-cs-side pl-3 pr-3.5 text-left font-sans outline-none hover:border-cs-faint focus-visible:border-cs-local disabled:opacity-60";
function Card({ name, line, title, onOpen, ...rest }: { name: string; line: string; title: string; onOpen?: () => void; "data-made-card": string }) {
  return (
    <button type="button" title={title} disabled={!onOpen} onClick={onOpen} className={look} {...rest}>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-cs-raised"><ShellIcon name="artifact" size={17} /></span>
      <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium leading-5 text-cs-text">{name}</span><span className="block truncate text-[13px] leading-5 text-cs-muted">{line}</span></span>
      <span className="shrink-0 text-[13px] text-cs-muted">Open</span>
    </button>
  );
}

/** A file a turn made, under its reply. */
export function MadeFileCard({ file, end, onOpen }: { file: DocumentFile; /** When the turn ended. */ end?: number; onOpen: (path: string) => void }) {
  const versions = useVersions(file.path);
  const version = versionAt(versions, end);
  return <Card data-made-card={file.path} name={artifactName(file.path)} title={file.relativePath} line={`${kindLabel(file.path)}${versions.length > 1 && version ? `, version ${version.n}` : ""}`} onOpen={() => onOpen(file.path)} />;
}
/** A page or document kept in the app. */
export const SavedCard = ({ card, onOpen }: { card: ArtifactCard & Partial<Artifact>; onOpen?: (id: string) => void }) => (
  <Card data-made-card={card.id} name={card.title} title={`Open ${card.title}`} line={card.kind === "html" ? "Web page" : "Document"} onOpen={onOpen && (() => onOpen(card.id))} />
);
