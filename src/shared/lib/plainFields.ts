const PLAIN = [
  ["autocorrect", "off"],
  ["autocapitalize", "off"],
  ["spellcheck", "false"],
] as const;

/**
 * A one-line field in this app holds a name, a path, an address or a search,
 * never prose. macOS would "correct" it ("luna" becomes "Luna"), and the first
 * click on a result then only takes the correction. A field that says otherwise
 * itself keeps what it says. Set on focus, so it holds for every field there is.
 */
export function installPlainFields(root: Document = document): () => void {
  const onFocus = (event: FocusEvent) => {
    const field = event.target;
    if (!(field instanceof HTMLInputElement)) return;
    for (const [name, value] of PLAIN) if (!field.hasAttribute(name)) field.setAttribute(name, value);
  };
  root.addEventListener("focusin", onFocus);
  return () => root.removeEventListener("focusin", onFocus);
}
