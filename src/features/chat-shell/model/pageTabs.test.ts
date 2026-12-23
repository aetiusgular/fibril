import { expect, it } from "vitest";
import { pageOf, pageSaid, setPage } from "./pageTabs";

const HOME = "http://localhost:4555/";
const WORK = "http://localhost:4555/work";

it("takes Back and Forward from the page's own history, not from its address", () => {
  pageSaid("a", { kind: "loaded", value: WORK, at: { url: WORK, back: false, forward: false } });
  pageSaid("a", { kind: "loaded", value: HOME, at: { url: HOME, back: true, forward: false } });
  // A link to the page you came from is a step on, though Back leads there too.
  pageSaid("a", { kind: "loading", value: WORK });
  expect(pageOf("a")).toMatchObject({ url: HOME, loading: true });
  pageSaid("a", { kind: "loaded", value: WORK, at: { url: WORK, back: true, forward: false } });
  expect(pageOf("a")).toMatchObject({ url: WORK, loading: false, back: true, forward: false });
});

it("follows a page that changes its address with its title, without a load", () => {
  pageSaid("b", { kind: "loaded", value: HOME, at: { url: HOME, back: false, forward: false } });
  pageSaid("b", { kind: "title", value: "Work", at: { url: WORK, back: true, forward: false } });
  expect(pageOf("b")).toMatchObject({ url: WORK, title: "Work", back: true });
});

it("ignores the blank page before the first one, and keeps both buttons where nobody tells", () => {
  setPage("c", { url: HOME });
  pageSaid("c", { kind: "loaded", value: "about:blank", at: { url: "about:blank", back: false, forward: false } });
  expect(pageOf("c").url).toBe(HOME);
  pageSaid("c", { kind: "loaded", value: WORK });
  expect(pageOf("c")).toMatchObject({ url: WORK, back: true, forward: true });
});
