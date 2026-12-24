// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ gone: [] as string[], fail: "" }));
vi.mock("../../sessions/data/sessionStore", () => ({
  listSessionsByProject: async () => [{ id: "chat-1" }, { id: "chat-2" }],
  deleteSession: async (id: string) => void store.gone.push(id),
}));
vi.mock("../../automations/model/automations", () => ({
  listAutomations: async () => [{ id: "mine", cwd: "/code/kit" }, { id: "also-mine", cwd: "/code/kit/" }, { id: "other", cwd: "/code/other" }],
  deleteAutomation: async (id: string) => {
    if (id === store.fail) throw new Error("no");
    store.gone.push(id);
  },
}));
vi.mock("./projectLogos", () => ({ clearProjectLogo: async () => undefined }));
vi.mock("./chatBackground", () => ({ clearProjectChatBackground: async () => undefined }));
const { removeProjectData } = await import("./projectData");

beforeEach(() => { store.gone = []; store.fail = ""; });

it("takes a project's scheduled tasks with it, before its chats", async () => {
  await removeProjectData("/code/kit");
  expect(store.gone).toEqual(["mine", "also-mine", "chat-1", "chat-2"]);
});

it("goes on when one of them cannot be deleted", async () => {
  store.fail = "mine";
  await removeProjectData("/code/kit");
  expect(store.gone).toEqual(["also-mine", "chat-1", "chat-2"]);
});
