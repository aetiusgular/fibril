import { expect, it } from "vitest";
import type { GithubPrChecks } from "../inbox/model/githubPrChecks";
import type { GithubWorkItemComment } from "../inbox/model/githubTasks";
import { MOST_LISTED, newsOf } from "./prNews";

const checks: GithubPrChecks = { headOid: "h", state: "OPEN", mergeable: "MERGEABLE", checks: [] };
const said = (id: number): GithubWorkItemComment => ({ id: `c${id}`, kind: "comment", author: "ann", body: "", createdAt: "", url: "", state: "", path: "", line: null, resolved: false, threadId: "", replies: [] });
/** What GitHub gives of them: the newest. */
const listed = (all: GithubWorkItemComment[]) => ({ comments: all.slice(-MOST_LISTED) });

it("takes no old comment for a new one when another is deleted from a long list", () => {
  const all = Array.from({ length: MOST_LISTED + 1 }, (_, at) => said(at));
  const { seen } = newsOf(checks, listed(all), undefined);
  expect(seen.comments).not.toContain("c0");
  expect(newsOf(checks, listed(all.slice(0, -1)), seen).lines).toEqual([]);
  expect(newsOf(checks, listed([...all.slice(0, -1), said(500)]), seen).lines).toHaveLength(1);
});

it("tells every comment when all of a long list are new", () => {
  const { seen } = newsOf(checks, { comments: [said(1000)] }, undefined);
  expect(newsOf(checks, listed(Array.from({ length: 150 }, (_, at) => said(at))), seen).lines).toHaveLength(11);
});
