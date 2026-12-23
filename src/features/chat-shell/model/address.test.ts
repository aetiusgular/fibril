import { describe, expect, it } from "vitest";
import { SEARCHES, searchUrl, surelyAddress, typedAddress } from "./address";

describe("what is typed into a browser tab", () => {
  it.each([
    // A site: encrypted first, and plain where it has nothing else.
    ["google.com", "https://google.com/", "http://google.com/"],
    ["  bbc.co.uk/news?page=2  ", "https://bbc.co.uk/news?page=2", "http://bbc.co.uk/news?page=2"],
    ["Example.COM", "https://example.com/", "http://example.com/"],
    ["google.com.", "https://google.com/", "http://google.com/"],
    ["münchen.de", "https://xn--mnchen-3ya.de/", "http://xn--mnchen-3ya.de/"],
    ["tower.tail1234.ts.net", "https://tower.tail1234.ts.net/", "http://tower.tail1234.ts.net/"],
    // A port of one's own choosing is a plain server far more often.
    ["example.com:8080", "http://example.com:8080/", "https://example.com:8080/"],
    ["tower.tail1234.ts.net:3000/x", "http://tower.tail1234.ts.net:3000/x", "https://tower.tail1234.ts.net:3000/x"],
    ["example.com:8443", "https://example.com:8443/", undefined],
    // This computer and the network around it.
    ["localhost", "http://localhost/", undefined],
    ["localhost:3000/app#top", "http://localhost:3000/app#top", undefined],
    ["127.0.0.1:5173", "http://127.0.0.1:5173/", undefined],
    ["192.168.1.5:3000", "http://192.168.1.5:3000/", undefined],
    ["100.64.0.7", "http://100.64.0.7/", undefined],
    ["[::1]:8080", "http://[::1]:8080/", undefined],
    ["tower:8081", "http://tower:8081/", undefined],
    ["tower/", "http://tower/", undefined],
    ["tonys-mac.local:8931", "http://tonys-mac.local:8931/", undefined],
    // Written out: exactly that.
    ["https://example.com/a?b=c d".replace(" d", ""), "https://example.com/a?b=c", undefined],
    ["http://example.com", "http://example.com/", undefined],
  ])("opens %s", (text, url, orElse) => {
    expect(typedAddress(text)).toEqual(orElse ? { url, orElse } : { url });
  });

  it.each([
    "google", "weather oslo", "what is localhost:3000", "ada@example.com", "node.js", "package.json", "App.tsx:120",
    "1.5", "v1.2.3", "2026", "10.0.0.256", "16:9", "john3:16", "e.g.", "etc.", "and/or", "TCP/IP", "C++", "define:word", "", "   ",
  ])("searches for %j", (text) => {
    expect(typedAddress(text)).toBeNull();
  });

  it("hands on what is no web page, so the refusal can be shown in words", () => {
    expect(typedAddress("file:///etc/hosts")).toEqual({ url: "file:///etc/hosts" });
    expect(typedAddress("about:blank")).toEqual({ url: "about:blank" });
  });

  it("puts the words into the search as they were typed", () => {
    expect(searchUrl("c++ & rust?", "google")).toBe("https://www.google.com/search?q=c%2B%2B%20%26%20rust%3F");
    for (const [engine, { at }] of Object.entries(SEARCHES)) expect(searchUrl("a b", engine as keyof typeof SEARCHES)).toBe(`${at}a%20b`);
  });
});

describe("where a file's name may be typed too", () => {
  it("offers a page only for what is hardly anything else", () => {
    for (const [text, url] of [
      ["https://example.com/x", "https://example.com/x"], ["example.com", "https://example.com/"], ["localhost:3000", "http://localhost:3000/"],
      ["192.168.1.5:3000", "http://192.168.1.5:3000/"], ["tower:8081", "http://tower:8081/"], ["tower.tail1234.ts.net:3000", "http://tower.tail1234.ts.net:3000/"],
    ]) expect(surelyAddress(text)).toBe(url);
    for (const text of ["readme.md", "main.rs", "main.rs:120", "notes", "src/", "src/app", "about:blank"]) expect(surelyAddress(text)).toBeNull();
  });
});
