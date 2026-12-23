import { expect, it } from "vitest";
import { askPage, leaveProblem, pageOf, pageSaid, problemWords, setPage, stopPage } from "./pageTabs";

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

const GONE = "https://googe.com/";
const at = (url: string) => ({ url, back: false, forward: false });
const answered = (id: string, url: string) => {
  pageSaid(id, { kind: "loading", value: url, at: at(url) });
  pageSaid(id, { kind: "loaded", value: url, at: at(url) });
};

it("shows where a link led as soon as the page answers, not once every picture is there", () => {
  answered("d", HOME);
  pageSaid("d", { kind: "asked", value: WORK });
  expect(pageOf("d")).toMatchObject({ url: HOME, loading: true });
  pageSaid("d", { kind: "loading", value: WORK, at: { url: WORK, back: true, forward: false } });
  expect(pageOf("d")).toMatchObject({ url: WORK, shown: WORK, loading: true, back: true });
});

it("keeps the page that was there while another does not open, and goes back to it", () => {
  answered("e", HOME);
  askPage("e", GONE);
  expect(pageOf("e")).toMatchObject({ url: GONE, shown: HOME, asked: true, loading: true });
  // The old page may still change its title, or finish. That does not bring its address back.
  pageSaid("e", { kind: "title", value: "Tick", at: at(HOME) });
  expect(pageOf("e")).toMatchObject({ url: GONE, title: "" });
  pageSaid("e", { kind: "failed", value: GONE, why: { cause: "slow", text: "The request timed out." } });
  expect(pageOf("e")).toMatchObject({ url: GONE, shown: HOME, asked: false, loading: false, problem: { cause: "slow" } });
  pageSaid("e", { kind: "title", value: "Tock", at: at(HOME) });
  expect(pageOf("e").url).toBe(GONE);
  leaveProblem("e");
  expect(pageOf("e")).toMatchObject({ url: HOME, problem: null, loading: false });
});

it("forgets the problem once a page answers", () => {
  askPage("f", GONE);
  pageSaid("f", { kind: "failed", value: GONE, why: { cause: "unknown", text: "" } });
  askPage("f", HOME);
  expect(pageOf("f").problem).toBeNull();
  pageSaid("f", { kind: "failed", value: HOME, why: { cause: "refused", text: "" } });
  // A page can also go somewhere by itself.
  answered("f", WORK);
  expect(pageOf("f")).toMatchObject({ url: WORK, shown: WORK, problem: null });
});

it("says that a page was stopped only where there is none to go back to", () => {
  askPage("g", GONE);
  stopPage("g");
  expect(pageOf("g")).toMatchObject({ url: GONE, loading: false, asked: false, problem: { cause: "stopped" } });
  answered("h", HOME);
  askPage("h", GONE);
  stopPage("h");
  expect(pageOf("h")).toMatchObject({ url: HOME, loading: false, problem: null });
  // A link that turned out to be a download ends the same way.
  pageSaid("h", { kind: "asked", value: `${HOME}a.zip` });
  pageSaid("h", { kind: "stopped", value: "" });
  expect(pageOf("h")).toMatchObject({ url: HOME, loading: false, problem: null });
});

it("holds a page's question until it is answered, or the page is gone", () => {
  answered("i", HOME);
  const ask = { kind: "confirm" as const, host: "example.com", preset: "" };
  pageSaid("i", { kind: "dialog", value: "Delete it?", ask });
  expect(pageOf("i").dialog).toEqual({ ...ask, text: "Delete it?" });
  // Its title may still change, and that says nothing about the question.
  pageSaid("i", { kind: "title", value: "Tick", at: at(HOME) });
  expect(pageOf("i").dialog).not.toBeNull();
  askPage("i", WORK);
  expect(pageOf("i").dialog).toBeNull();
  pageSaid("i", { kind: "dialog", value: "", ask });
  pageSaid("i", { kind: "loading", value: WORK, at: at(WORK) });
  expect(pageOf("i").dialog).toBeNull();
});

it("says in words what went wrong, and what helps", () => {
  const words = (cause: string, url: string, text = "") => problemWords({ cause, url, text });
  expect(words("unknown", GONE)).toMatchObject({ title: "googe.com was not found.", search: "googe.com" });
  expect(words("slow", GONE)).toMatchObject({ title: "googe.com did not answer.", search: "googe.com" });
  // Nobody looks up their own server.
  expect(words("refused", "http://localhost:3000/a")).toMatchObject({ title: "Nothing answers at localhost:3000.", search: "" });
  expect(words("refused", "https://example.com/")).toMatchObject({ title: "example.com refused the connection." });
  expect(words("offline", GONE).title).toBe("You are offline.");
  expect(words("unsafe", "https://expired.badssl.com/")).toMatchObject({ title: "The certificate of expired.badssl.com is not valid.", outside: true });
  expect(words("download", "https://example.com/a.zip")).toMatchObject({ title: "This address is a download.", outside: true });
  // Anything else in the system's own words.
  expect(words("other", "https://example.com/", "Not allowed to use restricted network port")).toEqual({
    title: "example.com did not open.", note: "Not allowed to use restricted network port", search: "", outside: false,
  });
  expect(words("other", "file:///etc/hosts", "Only web addresses open here.").title).toBe("This address did not open.");
});
