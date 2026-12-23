import { parseHttpUrl, isLoopbackHost } from "../../model-setup/model/loopback";
import { harnessIsHosted } from "../../server-locality/model/locality";
import type { AgentModel } from "../../sessions/model/models";

/** Where a model runs: this computer, a machine on your own network, or a company's servers. */
export type ModelPlace = "local" | "network" | "hosted" | "unknown";

export function urlPlace(url: string | undefined): ModelPlace {
  const parsed = parseHttpUrl(url);
  if (!parsed || parsed.username || parsed.password) return url ? "hosted" : "unknown";
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isLoopbackHost(host)) return "local";
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)\d/.test(host) && /^[\d.]+$/.test(host)) return "network";
  // Tailscale's own range and names.
  const tail = /^100\.(\d+)\.\d+\.\d+$/.exec(host);
  if (tail && +tail[1] >= 64 && +tail[1] <= 127) return "network";
  if (/^fd[0-9a-f]{2}:/.test(host) || host.endsWith(".ts.net") || host.endsWith(".local") || !host.includes(".")) return "network";
  return "hosted";
}

export function modelPlace(model: Pick<AgentModel, "harness" | "place">): ModelPlace {
  return harnessIsHosted(model.harness) ? "hosted" : (model.place ?? "unknown");
}
export const PLACE_LABEL: Record<ModelPlace, string> = {
  local: "On this computer",
  network: "On your network",
  hosted: "Hosted",
  unknown: "",
};
/** Your own machines, as opposed to a company's. */
export const isYours = (place: ModelPlace) => place === "local" || place === "network";
