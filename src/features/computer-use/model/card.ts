import {
  harnessIsHosted,
  modelRoutePart,
  type LocalitySession,
} from "../../server-locality/model/locality";
import { IS_MAC } from "../../../platform/tauri/platform";
import type { AppInfo, AppWarning } from "./client";

export const HERE = IS_MAC ? "this Mac" : "this computer";

/**
 * What the approval card for one app says (C2, C5). Plain strings: the card
 * renders them as text, never as markup, and the app name and the agent's
 * reason come from outside and are shown as given, on one line each.
 */
export type CardText = {
  title: string;
  /** The app as granted: its name and bundle id. */
  app: string;
  /** The agent's reason, quoted as its words. Empty when it gave none. */
  reason: string;
  /** Always shown. */
  scope: string;
  /** Where screenshots go. */
  screen: string;
  /** The extra warning for a terminal, Finder, System Settings, a browser or
   * an app that runs code. */
  warning?: string;
  /** Shown when the app found lives outside /Applications and /System. */
  origin?: string;
  /** Shown when the chat runs without a model known to read images. */
  vision?: string;
  allow: string;
  deny: string;
};

const WARNING_TEXT: Record<AppWarning, string> = {
  terminal:
    "This is a terminal. Typing into it runs commands as you, outside every sandbox and approval rule in Fibril.",
  finder:
    "This is a file manager. It can open, move, rename and delete any file you can, in any folder.",
  systemSettings:
    "These are the system's settings. They can change privacy grants, the firewall, users and passwords.",
  runsCode:
    "This app runs code or scripts it is given. Typing into it can run commands as you, outside every sandbox.",
  browser:
    "This is your own browser, with every site you are signed in to. In it the agent can read, send and buy as you. For pages that need no sign-in, the browser tab in Fibril is safer.",
};

/** Whether screenshots from this chat reach a model that is not on this Mac. */
export function screenLeavesMac(session: LocalitySession): boolean {
  if (harnessIsHosted(session.harness)) return true;
  return modelRoutePart(session).locality !== "local";
}

export function cardText(input: {
  app: AppInfo;
  /** The agent's own words, when it asked. Absent when you added the app. */
  reason?: string;
  session: LocalitySession;
  /** The chat's switch says to run without a vision model. */
  withoutVision?: boolean;
}): CardText {
  const name = oneLine(input.app.name || input.app.bundleId);
  const hosted = screenLeavesMac(input.session);
  return {
    // The bundle id is in the title: a name is only what the app's own
    // Info.plist says, and a planted copy can borrow any name (review, 6).
    title:
      name === input.app.bundleId
        ? `Allow this chat to use ${name}?`
        : `Allow this chat to use ${name} (${input.app.bundleId})?`,
    app: [
      input.app.name && input.app.name !== input.app.bundleId
        ? `${oneLine(input.app.name)} (${input.app.bundleId})`
        : input.app.bundleId,
      ...(input.app.inside ?? []),
    ].join(" and "),
    reason: input.reason ? oneLine(input.reason) : "",
    scope: `The agent can open and quit ${name}, see all its windows, and click and type in it, outside the chat's sandbox. Its folders, network and permission mode do not change. Until you stop computer use or quit Fibril.`,
    screen: hosted
      ? `Screenshots of ${name} go to the chat's model, which is not on ${HERE}: the provider sees them.`
      : `Screenshots of ${name} go to the chat's model on ${HERE}.`,
    ...(input.app.warning ? { warning: WARNING_TEXT[input.app.warning] } : {}),
    ...(input.app.path && !inSystemFolders(input.app.path)
      ? {
          origin: `This copy lives at ${oneLine(input.app.path)}, outside the folders for installed apps, where any program you run can put an app. Check it is the one you expect.`,
        }
      : {}),
    ...(input.withoutVision
      ? {
          vision:
            "This model is not known to read images. It works from the app's accessibility tree, so canvas, video and custom-drawn apps will not work.",
        }
      : {}),
    allow: "Allow for this chat",
    deny: "Deny",
  };
}

/** /Applications and the system's own app folders. */
export function inSystemFolders(path: string): boolean {
  return (
    !path.includes("/../") &&
    (path.startsWith("/Applications/") ||
      path.startsWith("/System/Applications/") ||
      path.startsWith("/System/Library/CoreServices/") ||
      // Linux: what the system, snap or flatpak put there.
      ["/usr/", "/bin/", "/opt/", "/snap/", "/var/lib/flatpak/"].some((folder) => path.startsWith(folder)))
  );
}

/** One line, no control or direction characters, at most 200 characters. */
export function oneLine(text: string): string {
  return Array.from(text.replace(/\s+/g, " "))
    .filter((c) => !/[\p{Cc}​-‏‪-‮⁠-⁤﻿]/u.test(c))
    .slice(0, 200)
    .join("")
    .trim();
}
