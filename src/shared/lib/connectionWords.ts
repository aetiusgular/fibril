/**
 * Why a connection failed, in words that name the address, or nothing when the
 * text is about something else. The texts are Node's (`connect ECONNREFUSED
 * host:port`, `getaddrinfo ENOTFOUND name`) and undici's connect timeout.
 */
export function connectionWords(text: string): string | undefined {
  const refused = /\bconnect ECONNREFUSED (\S+:\d+)/.exec(text)?.[1];
  if (refused) return `Nothing answers at ${refused}.`;
  const away =
    /\bconnect (?:ETIMEDOUT|EHOSTUNREACH|EHOSTDOWN|ENETUNREACH) (\S+:\d+)/.exec(text)?.[1] ??
    /\(attempted address(?:es)?: ([^,\s]+)/.exec(text)?.[1];
  if (away) return `${away} could not be reached.`;
  const name = /\bgetaddrinfo (?:ENOTFOUND|EAI_AGAIN) ([^\s,;)]+)/.exec(text)?.[1];
  return name ? `The name ${name} was not found.` : undefined;
}
