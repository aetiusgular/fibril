/** A question that waits for an answer carries this class. */
export const ASK_CARD_CLASS = "cs-ask-card";

/** Room above such a question, where the chat sets none of its own. */
const ASK_GAP_PX = 12;

/**
 * Scrolls a chat to where it follows and returns that offset. This is the
 * end, unless so much lies below a waiting question that the end would push
 * it out of view. Then it is the question.
 */
export function pinToEnd(el: HTMLElement): number {
  el.scrollTop = el.scrollHeight;
  const end = Math.max(0, el.scrollHeight - el.clientHeight);
  const ask = el.getElementsByClassName(ASK_CARD_CLASS)[0];
  const content = ask?.closest("[data-transcript-content]");
  const clip = content?.parentElement;
  if (!ask || !content || !clip) return end;
  // The follow motion shifts the content for a moment. The clip around it
  // stays, so the difference tells where the question comes to rest.
  const glide =
    content.getBoundingClientRect().top - clip.getBoundingClientRect().top;
  const gap =
    Number.parseFloat(getComputedStyle(el).scrollPaddingTop) || ASK_GAP_PX;
  const above =
    el.getBoundingClientRect().top +
    gap -
    (ask.getBoundingClientRect().top - glide);
  if (above <= 0) return end;
  el.scrollTop -= above;
  return Math.max(0, end - above);
}
