import { useCallback, useEffect, useMemo, useState } from "react";
import type { AgentModel } from "../../sessions/model/models";
import type { ModelSource } from "../../sessions/ui/modelSource";
import { HARNESSES, type HarnessId } from "../../sessions/model/session";
import { type NamedModel, namedModels } from "../../model-handoff/model/modelMentions";
import { remoteRequest } from "./connections";
import { isRemoteProvider, type HostModelCatalog, type RemoteMachine, type RemoteProvider } from "./protocol";
import { remoteModelControls } from "./remoteModels";
import { remoteProjectFor } from "./remoteProjects";

/** What a machine offered last, so its models have their names before it answers. */
const modelsKey = (environmentId: string) => `fibril.machineModels.v1:${environmentId}`;
export function storedCatalog(environmentId: string): HostModelCatalog | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(modelsKey(environmentId)) ?? "null") as HostModelCatalog | null;
    return value && typeof value.models === "object" && typeof value.errors === "object" ? value : undefined;
  } catch {
    return undefined;
  }
}
export function storeCatalog(environmentId: string, value: HostModelCatalog) {
  try {
    const text = JSON.stringify(value);
    if (text.length < 400_000) localStorage.setItem(modelsKey(environmentId), text);
  } catch {
    /* asked again next time */
  }
}

/** The models of a project's machine by name, as it offered them last. Undefined for a project on this computer. */
export function machineNames(cwd: string): NamedModel[] | undefined {
  const project = remoteProjectFor(cwd);
  if (!project) return undefined;
  const { models } = storedCatalog(project.environmentId) ?? { models: {} as HostModelCatalog["models"] };
  return namedModels(HARNESSES.filter((harness) => models[harness as RemoteProvider]), (harness) => models[harness as RemoteProvider] ?? []);
}

/** The models of a machine for something that is not a chat yet. */
export function useMachineModels(machine: RemoteMachine | undefined, projectId?: string): { source?: ModelSource; harnesses: RemoteProvider[] } {
  const environmentId = machine?.environmentId;
  const [catalog, setCatalog] = useState<{ of: string; value: HostModelCatalog }>();
  const [asked, setAsked] = useState(0);
  const refresh = useCallback(() => setAsked((count) => count + 1), []);
  useEffect(() => {
    if (!machine || !environmentId) return;
    let live = true;
    remoteRequest<HostModelCatalog>(machine.id, "models.list", projectId ? { projectId } : {}).then(
      (value) => {
        storeCatalog(environmentId, value);
        if (live) setCatalog({ of: environmentId, value });
      },
      // It is away: what it offered last stays.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [machine?.id, environmentId, projectId, asked]);
  const known = useMemo(
    () => (!environmentId ? undefined : catalog && catalog.of === environmentId ? catalog.value : storedCatalog(environmentId)),
    [catalog, environmentId],
  );
  return useMemo(() => {
    const harnesses = Object.keys(known?.models ?? {}).filter(isRemoteProvider);
    if (!machine) return { harnesses };
    const models = (harness: HarnessId) => known?.models[harness as RemoteProvider] ?? [];
    return {
      harnesses,
      source: {
        id: `remote:${machine.environmentId}`,
        machine: machine.name,
        modelsFor: models,
        resolve: (harness, id = "") => {
          const { model, settings } = remoteModelControls(known, harness as RemoteProvider, id, {}, undefined);
          return {
            ...(model ?? { id, harness, name: id && known ? id.replace(/^[a-z]+:/, "") : "Loading models…", nativeId: id.replace(/^[a-z]+:/, "") }),
            settings,
          } satisfies AgentModel;
        },
        find: (id) => harnesses.flatMap(models).find((model) => model.id === id),
        available: (harness) => harnesses.includes(harness as RemoteProvider),
        signedIn: (harness) => known?.signedIn?.[harness as RemoteProvider],
        probed: () => !!known,
        refresh,
      },
    };
  }, [known, machine?.environmentId, machine?.name, refresh]);
}
