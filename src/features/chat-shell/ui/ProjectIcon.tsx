import { projectLogoSrc } from "../../projects/model/projectLogos";
import { ProjectLogoIcon } from "../../projects/ui/ProjectLogoIcon";
import type { ShellProject } from "./ChatSidebar";
import { ShellIcon } from "./ShellIcon";

/** A project's own picture where one was picked, or a folder or repo in its color. */
export function ProjectIcon({ project, size = 16 }: { project?: Pick<ShellProject, "repo" | "color" | "logo"> | null; size?: number }) {
  if (!projectLogoSrc(project?.logo)) return <ShellIcon name={project?.repo ? "repo" : "folder"} size={size} color={project?.color} />;
  return (
    <span className="grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <ProjectLogoIcon path={project!.logo} className="size-full" />
    </span>
  );
}
