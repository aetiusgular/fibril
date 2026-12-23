import { expect, it } from "vitest";
import { withRecap } from "./recap";

it("puts what was said before ahead of the message, and after a command, which must stay first", () => {
  const recap = () => "## You\n\nName two fruits.\n\n### Pi\n\nPlum and fig.";
  const { text } = withRecap({ text: "And a third?", recap }, "Pi");
  expect(text).toMatch(/^<earlier_conversation>\nPi no longer has the earlier part of this conversation\./);
  expect(text).toContain("Plum and fig.");
  expect(text.endsWith("</earlier_conversation>\n\nAnd a third?")).toBe(true);
  expect(withRecap({ text: "/review now", recap }, "Pi").text).toMatch(/^\/review now\n\n<earlier_conversation>/);
});

it("leaves the message alone when there is nothing to tell", () => {
  expect(withRecap({ text: "Hi" }, "Pi").text).toBe("Hi");
  expect(withRecap({ text: "Hi", recap: () => "  " }, "Pi").text).toBe("Hi");
});
