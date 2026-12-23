import { describe, expect, it, vi } from "vitest";
import { chatToHandTo, registerChatBox, sendToChatBox } from "./chatAttach";
import { pictureAt, pictureFileName, pictureName } from "./pictures";

describe("what a picture shows", () => {
  it("names the page when the step named one", () => {
    expect(pictureName("browser_open http://localhost:8000/report")).toEqual({ name: "localhost:8000/report", url: "http://localhost:8000/report" });
    expect(pictureName("Open localhost:3000")).toEqual({ name: "localhost:3000", url: "http://localhost:3000" });
  });
  it("does not turn a file or a bare domain-like word into an address to open", () => {
    expect(pictureName("Read page.png")).toEqual({ name: "Read page.png" });
    expect(pictureName("browser_screenshot")).toEqual({ name: "Browser screenshot" });
  });
  it("gives a later screenshot the page opened before it", () => {
    const image = (title: string) => ({ ref: { id: title, path: title, mimeType: "image/png", size: 1 }, blockId: title, title });
    const images = [image("browser_open http://localhost:8000/a"), image("browser_screenshot"), image("Read cat.png")];
    expect(pictureAt(images, 1).name).toBe("localhost:8000/a");
    expect(pictureAt(images, 2).name).toBe("Read cat.png");
  });
});

describe("handing something to a chat box", () => {
  it("waits for the box, then gives it once", () => {
    const take = vi.fn();
    sendToChatBox("a", { files: [], text: "one" });
    const leave = registerChatBox("a", take);
    expect(take).toHaveBeenCalledTimes(1);
    sendToChatBox("b", { files: [], text: "other" });
    expect(take).toHaveBeenCalledTimes(1);
    leave();
    sendToChatBox("a", { files: [], text: "two" });
    expect(take).toHaveBeenCalledTimes(1);
  });
  it("goes to the chat used last, else one on screen, else the last one opened", () => {
    const open = [{ id: "a", onScreen: false }, { id: "b", onScreen: true }, { id: "c", onScreen: false }];
    expect(chatToHandTo(open, "a")).toBe("a");
    expect(chatToHandTo(open, "closed since")).toBe("b");
    expect(chatToHandTo(open)).toBe("b");
    expect(chatToHandTo([open[0], open[2]])).toBe("c");
    expect(chatToHandTo([])).toBeUndefined();
  });
});

it("saves a picture under the name of the file it was read from, or after what it shows", () => {
  expect(pictureFileName("Read docs/chart.png")).toBe("chart.png");
  expect(pictureFileName("Read /work/out/Screen shot.JPG")).toBe("shot.png");
  expect(pictureFileName("localhost:3000/menu")).toBe("localhost-3000-menu.png");
  expect(pictureFileName("…")).toBe("picture.png");
});
