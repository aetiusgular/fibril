import { invoke } from "@tauri-apps/api/core";
import {
  limitImportedHistory,
  sanitizeSessionRows,
} from "../../../../features/session-import/model/sessionImport";
import type {
  HarnessSessionRow,
  ImportedHistory,
  ListSessionsInput,
  ReadSessionInput,
} from "../../../../features/session-import/model/types";
import type { HarnessMcpServer, ListMcpServersInput } from "../../core/types";

/** What Pi keeps in its own files (`src-tauri/src/pi_files.rs`). Only `setPiMidTask` starts Pi, and has it write. */
async function ask<T>(command: string, args: Record<string, unknown>): Promise<T[]> {
  let answer: unknown;
  try {
    answer = await invoke<unknown>(command, args);
  } catch (error) {
    // Tauri rejects with the command's message as a plain string.
    throw error instanceof Error ? error : new Error(String(error));
  }
  return Array.isArray(answer) ? (answer as T[]) : [];
}

export const listPiConnectors = ({ cwd }: ListMcpServersInput) => ask<HarnessMcpServer>("pi_connectors", { cwd });

export const listPiPackages = (cwd: string) => ask<string>("pi_packages", { cwd });

/** The plugin that has Pi finish its task after a message in the middle of it (`src-tauri/src/pi_mid_task.rs`). */
export const hasPiMidTask = async (cwd: string) => (await listPiPackages(cwd)).some((source) => source.includes("pi-mid-task"));
export const setPiMidTask = (on: boolean) => invoke<void>("pi_mid_task", { on });

export const listPiSessions = async ({ cwd }: ListSessionsInput): Promise<HarnessSessionRow[]> =>
  sanitizeSessionRows(await ask("pi_sessions_list", { cwd }));

export const readPiSessionTurns = async ({ cwd, providerSessionId }: ReadSessionInput): Promise<ImportedHistory> =>
  limitImportedHistory(await ask("pi_session_turns", { cwd, id: providerSessionId }));
