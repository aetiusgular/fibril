import type { Block } from "../../sessions/model/session";

/**
 * Whether a press of "Allow" counts for a question. One that asks for a click (`clickOnly`)
 * takes a mouse or a trackpad alone: a key on a button that has the focus, and a press
 * through the accessibility interface, come as a click with no count. A program that macOS
 * lets control the pointer cannot be told apart.
 */
export function yesCounts(
  approval: NonNullable<Block["approval"]>,
  event: { detail: number; nativeEvent: { isTrusted: boolean } },
): boolean {
  return (
    !approval.clickOnly || (event.nativeEvent.isTrusted && event.detail > 0)
  );
}
