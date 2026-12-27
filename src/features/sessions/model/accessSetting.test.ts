// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { newChatFromSettings } from "../../../app/model/newWorkspaceSession";
import { saveShellSettings } from "../../chat-shell/model/shellSettings";
import { CapabilitySettings } from "../../chat-shell/ui/SettingsPages";
import { newTab } from "../../workspace/model/layout";
import {
  collectWorkspaceSnapshot,
  hydrateWorkspaceSnapshot,
} from "../../workspace/model/workspaceSnapshot";
import { followAccessSetting } from "./accessSetting";
import { newSession, type Block, type Session } from "./session";

const said = (block: Partial<Block> = {}): Block => ({ id: "u1", role: "user", text: "hello", ...block });
const modes = (sessions: Session[]) => sessions.map((session) => session.runtimeMode);
/** A chat opened while the setting was `access`. */
const opened = (access: "supervised" | "full-access"): Session => {
  saveShellSettings({ access });
  return newChatFromSettings("/repo/a");
};

beforeEach(() => localStorage.clear());

describe("a chat without a message", () => {
  it("follows the setting for new chats, in both directions", () => {
    expect(modes(followAccessSetting([opened("supervised")], "full-access"))).toEqual(["full-access"]);
    expect(modes(followAccessSetting([opened("full-access")], "supervised"))).toEqual(["supervised"]);
  });

  it("goes on following it", () => {
    const once = followAccessSetting([opened("supervised")], "full-access");
    expect(modes(once)).toEqual(["full-access"]);
    expect(modes(followAccessSetting(once, "supervised"))).toEqual(["supervised"]);
  });

  it("still follows it after a restart", () => {
    const chat = opened("supervised");
    const tab = newTab(chat.id);
    const saved = JSON.parse(JSON.stringify(collectWorkspaceSnapshot([tab], [chat], tab.id, "/repo/a", new Map())));
    const back = hydrateWorkspaceSnapshot(saved, new Map())!.sessions;
    expect(modes(back)).toEqual(["supervised"]);
    expect(modes(followAccessSetting(back, "full-access"))).toEqual(["full-access"]);
  });
});

describe("keeps its own", () => {
  const kept = (chat: Session) => followAccessSetting([chat], "full-access")[0];
  it.each<[string, Partial<Session>]>([
    ["a chat that has begun", { blocks: [said()] }],
    ["one whose first message is saved and not sent", { blocks: [said({ draft: true })] }],
    ["one at work", { busy: true }],
    ["one whose messages were taken back", { providerSessionId: "p1" }],
    ["one where the person picked it", { accessFromSettings: undefined }],
    ["one on another machine", { cwd: "remote://env/repo" }],
  ])("%s", (_, patch) => {
    const chat = { ...opened("supervised"), ...patch };
    expect(kept(chat)).toBe(chat);
  });

  it("one that another chat or a task opened", () => {
    const chat = newSession("codex", "/repo/a", undefined, "supervised");
    expect(kept(chat)).toBe(chat);
  });
});

it("leaves the list as it is when nothing changes", () => {
  const chats = [opened("full-access")];
  expect(followAccessSetting(chats, "full-access")).toBe(chats);
});

it("says so at the setting", () => {
  const page = renderToStaticMarkup(createElement(CapabilitySettings));
  expect(page).toContain("Chats that have begun keep theirs.");
});
