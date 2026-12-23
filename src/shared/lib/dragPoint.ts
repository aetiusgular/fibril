import { IS_WIN } from "../../platform/tauri/platform";

/**
 * Convert a Tauri drag-drop position to CSS pixels. The API types it as
 * PhysicalPosition, but only WebView2 on Windows reports physical pixels.
 * macOS (NSDraggingInfo) and GTK report logical points already.
 */
export function dragPointToClient(
  x: number,
  y: number,
  isWin: boolean = IS_WIN,
  scale: number = window.devicePixelRatio || 1,
): { x: number; y: number } {
  if (!isWin || scale === 1) return { x, y };
  return { x: x / scale, y: y / scale };
}

/** Whether something dropped at a point lands in `root`, and not on a window that lies over it. */
export function dropLandsIn(root: Element, x: number, y: number): boolean {
  const rect = root.getBoundingClientRect();
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return false;
  const over = document.elementFromPoint?.(x, y)?.closest('[aria-modal="true"]');
  return !over || over.contains(root);
}
