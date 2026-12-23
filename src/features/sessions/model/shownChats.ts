/** The chat being looked at, or every chat on screen when panes show several. */
export type ShownChats = string | undefined | ReadonlySet<string>;

export const isShown = (shown: ShownChats, id: string) =>
  typeof shown === "string" ? shown === id : !!shown?.has(id);
