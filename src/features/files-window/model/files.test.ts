import { describe, expect, it } from "vitest";
import { keyAction } from "./keys";
import { crumbsOf, dateOf, folderProblem, kindOf, nameToSave, sizeOf, sizeText, sortEntries, typedParts, wanted, type FileEntry, type Place } from "./listing";

const entry = (name: string, more: Partial<FileEntry> = {}): FileEntry => ({ name, path: `/home/ada/${name}`, isDir: false, package: false, hidden: false, size: 0, modified: null, closed: false, repo: false, items: null, ...more });
const folder = (name: string, more: Partial<FileEntry> = {}) => entry(name, { isDir: true, size: null, ...more });

describe("sizes, dates and kinds as each system writes them", () => {
  it("counts in thousands, but in 1024 on Windows", () => {
    expect([0, 1, 999, 48_213, 2_400_000, 3_210_000_000].map((bytes) => sizeText(bytes, "mac"))).toEqual(["0 bytes", "1 byte", "999 bytes", "48 KB", "2.4 MB", "3.21 GB"]);
    expect([48_213, 2_400_000].map((bytes) => sizeText(bytes, "ubuntu"))).toEqual(["48.2 kB", "2.4 MB"]);
    expect([0, 1, 48_213, 2_400_000].map((bytes) => sizeText(bytes, "windows"))).toEqual(["0 KB", "1 KB", "48 KB", "2,344 KB"]);
    // Rounding goes over to the next unit and not to "1000 KB".
    expect(sizeText(999_600, "mac")).toBe("1 MB");
  });

  it("says what is in a folder only where the system does", () => {
    const src = folder("src", { items: 1 });
    expect([sizeOf(src, "mac"), sizeOf(src, "windows"), sizeOf(src, "ubuntu")]).toEqual(["--", "", "1 item"]);
    expect(sizeOf(folder("Documents"), "ubuntu")).toBe("");
  });

  it("names today and yesterday", () => {
    const now = new Date(2026, 11, 23, 9, 30);
    const at = (...when: [number, number, number, number, number]) => ({ modified: new Date(...when).getTime() });
    expect(dateOf(at(2026, 11, 23, 1, 5), "mac", now)).toBe("Today at 1:05 AM");
    expect(dateOf(at(2026, 11, 22, 23, 59), "mac", now)).toBe("Yesterday at 11:59 PM");
    expect(dateOf(at(2026, 11, 22, 23, 59), "windows", now)).toBe("12/22/2026 11:59 PM");
    expect(dateOf(at(2026, 11, 23, 1, 5), "ubuntu", now)).toBe("01:05");
    expect(dateOf(at(2025, 10, 18, 1, 5), "ubuntu", now)).toBe("18 Nov 2025");
    expect(dateOf({ modified: null }, "mac", now)).toBe("--");
  });

  it("takes an app for one thing and not for a folder", () => {
    const app = folder("Fibril.app", { package: true });
    expect([kindOf(app, "mac"), kindOf(folder("src"), "mac"), kindOf(folder("src"), "windows")]).toEqual(["Application", "Folder", "File folder"]);
    expect([kindOf(entry("a.MD"), "mac"), kindOf(entry("a.xyz"), "mac"), kindOf(entry("Makefile"), "mac"), kindOf(entry("a.md"), "windows")]).toEqual(["Markdown", "XYZ File", "Document", "MD File"]);
  });
});

describe("the order of the list", () => {
  const all = [entry("b10.txt", { size: 5, modified: 3 }), folder("src", { modified: 1 }), entry("B9.txt", { size: 9, modified: 2 })];
  const names = (...order: Parameters<typeof sortEntries> extends [unknown, ...infer Rest] ? Rest : never) => sortEntries(all, ...order).map((one) => one.name);
  it("counts numbers in names, ignores case, and can put folders first", () => {
    expect(names({ by: "name", down: false }, false, "mac")).toEqual(["B9.txt", "b10.txt", "src"]);
    expect(names({ by: "name", down: true }, true, "windows")).toEqual(["src", "b10.txt", "B9.txt"]);
    expect(names({ by: "date", down: true }, false, "mac")).toEqual(["b10.txt", "B9.txt", "src"]);
    expect(names({ by: "size", down: true }, false, "mac")).toEqual(["B9.txt", "b10.txt", "src"]);
  });
});

describe("paths", () => {
  const places: Place[] = [{ id: "volume", name: "Macintosh HD", path: "/" }, { id: "volume", name: "Backup", path: "/Volumes/Backup" }];
  const trail = (path: string) => crumbsOf(path, "/Users/ada", places).map((crumb) => `${crumb.name}=${crumb.path}`);
  it("start at the home folder, or at the disk they are on", () => {
    expect(trail("/Users/ada/Projects/kit")).toEqual(["ada=/Users/ada", "Projects=/Users/ada/Projects", "kit=/Users/ada/Projects/kit"]);
    expect(trail("/Users/ada")).toEqual(["ada=/Users/ada"]);
    expect(trail("/Volumes/Backup/old")).toEqual(["Backup=/Volumes/Backup", "old=/Volumes/Backup/old"]);
    expect(trail("/etc/ssh")).toEqual(["Macintosh HD=/", "etc=/etc", "ssh=/etc/ssh"]);
    expect(trail("/")).toEqual(["Macintosh HD=/"]);
  });
  it("split into a folder and the start of a name while they are typed", () => {
    expect(typedParts("~")).toEqual({ folder: "~", rest: "" });
    expect(typedParts("/")).toEqual({ folder: "/", rest: "" });
    expect(typedParts("/et")).toEqual({ folder: "/", rest: "et" });
    expect(typedParts("~/Projects/ki")).toEqual({ folder: "~/Projects", rest: "ki" });
    expect(typedParts("C:\\Users\\a")).toEqual({ folder: "C:/Users", rest: "a" });
    // Without a start of its own it counts from the folder that was open.
    expect(typedParts("Pro", "/home/ada")).toEqual({ folder: "/home/ada", rest: "Pro" });
    expect(typedParts("Projects/ki", "/home/ada")).toEqual({ folder: "/home/ada/Projects", rest: "ki" });
    expect(typedParts("../", "/home/ada")).toEqual({ folder: "/home", rest: "" });
  });
});

it("a chooser takes the kinds of files it asked for", () => {
  const pictures = [{ name: "Images", extensions: ["png", "JPG"] }];
  expect([wanted(entry("a.PNG"), pictures), wanted(entry("a.jpg"), pictures), wanted(entry("a.txt"), pictures), wanted(entry("png"), pictures)]).toEqual([true, true, false, false]);
  expect(wanted(entry("a.txt"), [{ name: "All", extensions: ["*"] }])).toBe(true);
  expect([nameToSave(entry("a.png"), pictures), nameToSave(entry("plan.md"), pictures), nameToSave(entry("notes"), pictures), nameToSave(entry(".env"), pictures), nameToSave(entry("plan.md"), undefined)]).toEqual(["a.png", "plan.png", "notes.png", ".env.png", "plan.md"]);
  expect(wanted(entry("a.txt"), undefined)).toBe(true);
});

it("a reason is kept whatever shape it has", () => {
  expect(folderProblem({ kind: "denied", path: "/x" })).toEqual({ kind: "denied", path: "/x" });
  expect(folderProblem(new Error("no"))).toEqual({ kind: "other", path: "no" });
  expect(folderProblem("no")).toEqual({ kind: "other", path: "no" });
});

describe("keys", () => {
  const press = (key: string, more: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...more });
  it("follow the look, and Command and Control are the same key", () => {
    expect([keyAction("mac", true, press("Enter")), keyAction("mac", false, press("Enter")), keyAction("windows", true, press("Enter"))]).toEqual(["rename", "accept", "accept"]);
    for (const main of ["metaKey", "ctrlKey"] as const) {
      expect(keyAction("mac", true, press("Backspace", { [main]: true }))).toBe("trash");
      expect(keyAction("ubuntu", true, press("N", { [main]: true, shiftKey: true }))).toBe("newFolder");
      expect(keyAction("windows", true, press("l", { [main]: true }))).toBe("path");
    }
    expect([keyAction("windows", true, press("Backspace")), keyAction("windows", false, press("Backspace")), keyAction("ubuntu", true, press("Backspace"))]).toEqual(["back", "up", null]);
    expect([keyAction("ubuntu", true, press("Delete")), keyAction("mac", true, press("Delete"))]).toEqual(["trash", null]);
  });
  it("never delete anything while a file is being chosen", () => {
    const every = ["Backspace", "Delete", "d"].flatMap((key) => [{}, { metaKey: true }, { ctrlKey: true }].map((more) => press(key, more)));
    for (const look of ["mac", "windows", "ubuntu"] as const) expect(every.map((one) => keyAction(look, false, one))).not.toContain("trash");
  });
});
