/** Where words typed into a browser tab can go. */
export const SEARCHES = {
  google: { name: "Google", at: "https://www.google.com/search?q=" },
  duckduckgo: { name: "DuckDuckGo", at: "https://duckduckgo.com/?q=" },
  bing: { name: "Bing", at: "https://www.bing.com/search?q=" },
  brave: { name: "Brave", at: "https://search.brave.com/search?q=" },
};
export type SearchEngine = keyof typeof SEARCHES;
export const searchUrl = (words: string, engine: SearchEngine) => SEARCHES[engine].at + encodeURIComponent(words);

export type Asked = {
  url: string;
  /** The same page over the other of http and https, for a server that knows only that one. */
  orElse?: string;
};

/** Endings of files people look up, which no site has. */
const FILE = /\.(cfg|cjs|conf|cpp|css|csv|env|exe|gif|go|hpp|html?|ini|java|jpe?g|json|jsx?|kt|lock|log|lua|mjs|pdf|php|png|rb|scss|sql|svelte|svg|swift|toml|tsx?|txt|vue|wasm|webp|xml|ya?ml)$/;
const NUMBERS = /^\d{1,3}(\.\d{1,3}){3}$/;
/** This computer, or one on the network around it. Such a server seldom has a certificate. */
export const isNear = (host: string) =>
  !host.includes(".") || host.startsWith("[") || NUMBERS.test(host) || /\.(localhost|local|lan|home|internal|test|home\.arpa)$/.test(host);

/** The page someone typed the address of, or `null` for words to search for. */
export function typedAddress(text: string): Asked | null {
  const value = text.trim();
  if (!value || /\s/.test(value)) return null;
  const whole = (address: string) => {
    try {
      return new URL(address).href;
    } catch {
      return null;
    }
  };
  if (/^(https?|file|ftp|javascript|data|about|blob|chrome|view-source):/i.test(value)) return { url: whole(value) ?? value };
  const [, name, port] = /^(\[[\da-f:.]+\]|[^/?#:@]+)(?::(\d{1,5}))?(?=[/?#]|$)/i.exec(value) ?? [];
  // A page on a port below 80 is not a thing. `16:9` and `john3:16` are.
  if (!name || (port && Number(port) < 80)) return null;
  const host = name.toLowerCase().replace(/\.$/, "");
  if (!host.startsWith("[") && !NUMBERS.test(host)) {
    const parts = host.split(".");
    if (!parts.every((part) => /^[\p{L}\p{N}_][\p{L}\p{N}_-]*$/u.test(part))) return null;
    const last = parts[parts.length - 1];
    if (parts.length === 1 ? !(host === "localhost" || (port && /\p{L}/u.test(host)) || value === `${name}/`) : FILE.test(host) || !/^(\p{L}{2,}|xn--[a-z\d-]+)$/u.test(last)) return null;
  }
  const page = (scheme: string) => whole(`${scheme}://${host}${value.slice(name.length)}`);
  const [plain, secure] = [page("http"), page("https")];
  if (!plain || !secure) return null;
  if (port === "443" || port === "8443") return { url: secure };
  if (isNear(host)) return { url: plain };
  return port ? { url: plain, orElse: secure } : { url: secure, orElse: plain };
}

/** For a field where a file's name may be typed too: only what is hardly anything else. */
export function surelyAddress(text: string): string | null {
  const asked = typedAddress(text);
  // `src/` is a folder here.
  if (!asked || !/^https?:/.test(asked.url) || /^[^.:]+\/$/.test(text.trim())) return null;
  const { hostname } = new URL(asked.url);
  return /^https?:/i.test(text.trim()) || isNear(hostname) || /\.(com|org|net|dev|io|app|ai|co|sh|me)$/.test(hostname) ? asked.url : null;
}
