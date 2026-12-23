import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const HOLDS_LINE = /\bleading-(?!none\b)/;
const LARGE_TEXT = /\btext-(xs|sm|base|lg|xl)\b/;

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(at);
    return entry.name.endsWith(".tsx") ? [at] : [];
  });
}

/**
 * `truncate` cuts at the edge of the line. With `leading-none` the line ends
 * where g, p and y still go on, so "gate" reads as "qate". `leading-label`
 * is the line height for such text.
 */
it("leaves room for the bottom of letters where text is cut short", () => {
  const cut: string[] = [];
  for (const file of sources("src")) {
    const text = fs.readFileSync(file, "utf8");
    if (!text.includes("leading-none") || !text.includes("truncate")) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const classes = (node: ts.JsxElement | ts.JsxSelfClosingElement) => {
      const { attributes } = ts.isJsxElement(node) ? node.openingElement : node;
      const named = attributes.properties.find((item) => ts.isJsxAttribute(item) && item.name.getText() === "className");
      return named?.getText() ?? "";
    };
    const visit = (node: ts.Node, low: boolean) => {
      let tight = low;
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const own = classes(node);
        if (HOLDS_LINE.test(own)) tight = false;
        else if (/\bleading-none\b/.test(own)) tight = true;
        else if (LARGE_TEXT.test(own)) tight = false;
        // Its own padding is room enough, and a field draws its text itself.
        const roomy = /[\s"`]p[yb]?-(?!0[\s"`])/.test(own) || (ts.isJsxSelfClosingElement(node) && node.tagName.getText() === "input");
        // A pill of a fixed height cuts nothing: its text is a child of its own.
        const pill = /[\s"`]flex[\s"`]/.test(own);
        if (tight && !roomy && !pill && /\btruncate\b/.test(own)) {
          cut.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
        }
      }
      ts.forEachChild(node, (child) => visit(child, tight));
    };
    visit(source, false);
  }
  expect(cut).toEqual([]);
});
