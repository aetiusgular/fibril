import { act } from "react";

const buttons = () =>
  Array.from(document.querySelectorAll<HTMLButtonElement>("[data-composer-plus] button"));

/**
 * For tests: finds a row of the open plus menu by its name, looking into the
 * side menus of its groups one after the other.
 */
export async function plusMenuRow(name: string): Promise<HTMLButtonElement | undefined> {
  const find = () =>
    buttons().find((button) => !button.dataset.plusGroup && button.textContent?.startsWith(name));
  for (const id of ["", "tools", "browser", "more"]) {
    const group = id && buttons().find((button) => button.dataset.plusGroup === id);
    if (group) await act(async () => group.click());
    const found = find();
    if (found) return found;
  }
  return undefined;
}
