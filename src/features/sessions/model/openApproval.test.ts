import { expect, it } from "vitest";
import { openApproval } from "./openApproval";
import type { Block } from "./session";

const user = { id: "u", role: "user", text: "x" } as Block;
const ask = (requestId: number, decided?: "allow") => ({ id: `${requestId}`, role: "approval", text: "", approval: { requestId, decided } }) as Block;
it("finds the one open question of the running turn", () => {
  expect(openApproval([user, ask(1, "allow"), ask(2)])).toBe(2);
  expect(openApproval([user, ask(1), ask(2)])).toBeNull();
  expect(openApproval([user, ask(1), user])).toBeNull();
  expect(openApproval([user, ask(0)])).toBe(0);
  expect(openApproval([])).toBeNull();
});
