import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { flushSync } from "react-dom";
import { setGrabbing, suppressTextSelection } from "../lib/drag";
import { reorderMotion } from "../lib/motion";
import { moveItem } from "../lib/reorder";

export type ReorderExternalDrop<T extends string> = {
  /** Return true while the pointer is over an external drop target. */
  onMove: (id: T, event: globalThis.PointerEvent) => boolean;
  /** Return true when the external target consumed the drop. */
  onDrop: (id: T, event: globalThis.PointerEvent) => boolean;
  onEnd?: (id: T) => void;
};

/**
 * Index range (inclusive) a dragged item may land in. The handle stops at the
 * range's edges and only items inside it make room, so a bounded drag never
 * looks like it left its group.
 */
export type ReorderSpan<T extends string> = (
  id: T,
  ids: T[],
) => { start: number; end: number } | undefined;

/** How long a button-less move waits for a late pointerup before cancelling. */
const LOST_POINTERUP_GRACE = 150;

/**
 * Direct manipulation for a row or column of items. Items may differ in size
 * and margins; the container is assumed to space them with a uniform gap and
 * non-collapsing margins (flex or grid), so slots can be laid out from measured
 * sizes.
 */
export function useAnimatedReorder<T extends string>(
  ids: T[],
  onReorder: (ids: T[], movedId: T) => void,
  axis: "x" | "y" = "x",
  externalDrop?: ReorderExternalDrop<T>,
  span?: ReorderSpan<T>,
) {
  const nodes = useRef(new Map<T, HTMLElement>());
  const [draggingId, setDraggingId] = useState<T | null>(null);
  const latest = useRef({ ids, onReorder, externalDrop, span });
  useLayoutEffect(() => {
    latest.current = { ids, onReorder, externalDrop, span };
  }, [ids, onReorder, externalDrop, span]);
  const cleanup = useRef<(() => void) | null>(null);
  const finishSettling = useRef<(() => void) | null>(null);
  const suppressClickUntil = useRef(0);
  const orderKey = ids.join("\0");

  useLayoutEffect(() => () => cleanup.current?.(), [orderKey]);

  const setItemRef = useCallback((id: T, node: HTMLElement | null) => {
    if (node) nodes.current.set(id, node);
    else nodes.current.delete(id);
  }, []);

  const onItemPointerDown = useCallback(
    (id: T, event: ReactPointerEvent) => {
      if (event.button !== 0) return;
      finishSettling.current?.();
      if (cleanup.current) return;
      // A new press is a click candidate, even immediately after a previous drag.
      suppressClickUntil.current = 0;
      const items = latest.current.ids;
      const from = items.indexOf(id);
      if (items.length < 2 || from < 0) return;
      const range = latest.current.span?.(id, items);
      // The range always holds the item itself and stays inside the list.
      const first = Math.max(0, Math.min(from, range?.start ?? 0));
      const last = Math.min(
        items.length - 1,
        Math.max(from, range?.end ?? items.length - 1),
      );
      // Alone in its range it has no slot to move to, but it can still be
      // dragged out, such as a project's only tab onto another project's pane.
      if (first === last && !latest.current.externalDrop) return;
      const elements = items.map((item) => nodes.current.get(item));
      if (elements.some((element) => !element)) return;
      const tabs = elements as HTMLElement[];
      // Measure once: animated positions must not affect the drop calculation.
      const rects = tabs.map((element) => {
        const rect = element.getBoundingClientRect();
        const start = axis === "x" ? rect.left : rect.top;
        const size = axis === "x" ? rect.width : rect.height;
        return { start, size, end: start + size };
      });
      // Margins travel with their item, so an item with its own trailing
      // spacing keeps it in every slot, including the last one. Whatever
      // spacing remains between the first pair is the container's gap. Only the
      // range is laid out: spacing past its edges, such as the wider gap before
      // the next project's tabs, belongs to items that never move.
      const margins = tabs.map((element) => {
        const style = window.getComputedStyle(element);
        const margin = (value: string) => parseFloat(value) || 0;
        return axis === "x"
          ? {
              before: margin(style.marginLeft),
              after: margin(style.marginRight),
            }
          : {
              before: margin(style.marginTop),
              after: margin(style.marginBottom),
            };
      });
      const gap =
        first === last
          ? 0
          : rects[first + 1].start -
            rects[first].end -
            margins[first].after -
            margins[first + 1].before;
      const origin = rects[first].start - margins[first].before;
      /** Start position of each item when the dragged item is moved to index `to`. */
      const layout = (to: number) => {
        const starts = rects.map((rect) => rect.start);
        let position = origin;
        for (const index of moveItem(
          items.map((_, i) => i),
          from,
          to,
        ).slice(first, last + 1)) {
          position += margins[index].before;
          starts[index] = position;
          position += rects[index].size + margins[index].after + gap;
        }
        return starts;
      };
      // Offsets at which the dragged item sits exactly in each destination
      // slot. Choosing the nearest slot, rather than the nearest original item,
      // keeps every position reachable when items differ in size.
      const slots = items.map((_, to) =>
        to < first || to > last ? 0 : layout(to)[from] - rects[from].start,
      );
      const transform = (offset: number) =>
        axis === "x"
          ? `translate3d(${offset}px, 0, 0)`
          : `translate3d(0, ${offset}px, 0)`;
      const coordinate = axis === "x" ? "clientX" : "clientY";
      const handle = tabs[from];
      const scrollProperty = axis === "x" ? "scrollLeft" : "scrollTop";
      const scrollParents: { element: HTMLElement; start: number }[] = [];
      for (
        let element = handle.parentElement;
        element;
        element = element.parentElement
      ) {
        scrollParents.push({ element, start: element[scrollProperty] });
      }
      const pointerId = event.pointerId;
      const startPosition = event[coordinate];
      const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      const { duration: motionDuration, easing } = reorderMotion();
      const duration = reducedMotion ? 0 : motionDuration;
      const transition = `transform ${duration}ms ${easing}`;
      let restoreSelection: (() => void) | undefined;
      let active = false;
      let settling = false;
      let destination = from;
      let frame = 0;
      let pointerPosition = startPosition;
      let overExternalTarget = false;
      let finishTimer: ReturnType<typeof setTimeout> | undefined;
      let lostPointerUpTimer: ReturnType<typeof setTimeout> | undefined;

      function releasePointer() {
        for (const element of tabs) delete element.dataset.reordering;
        delete handle.dataset.dragging;
        if (restoreSelection) {
          restoreSelection();
          restoreSelection = undefined;
          setGrabbing(false);
        }
        if (handle.hasPointerCapture(pointerId))
          handle.releasePointerCapture(pointerId);
      }

      function reset() {
        window.removeEventListener("pointerdown", onNextPointerDown, true);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKey);
        window.removeEventListener("blur", onCancel);
        window.removeEventListener("scroll", onScroll, true);
        window.clearTimeout(finishTimer);
        window.clearTimeout(lostPointerUpTimer);
        window.cancelAnimationFrame(frame);
        for (const element of tabs) {
          element.style.removeProperty("transition");
          element.style.removeProperty("transform");
          delete element.dataset.settling;
        }
        releasePointer();
        if (active) suppressClickUntil.current = performance.now() + 400;
        latest.current.externalDrop?.onEnd?.(id);
        cleanup.current = null;
        finishSettling.current = null;
        setDraggingId(null);
      }

      /** Shifts every other item to where it sits when the dragged item occupies slot `to`. */
      function preview(to: number) {
        const starts = layout(to);
        for (let index = 0; index < tabs.length; index++) {
          if (index === from) continue;
          tabs[index].style.transform = transform(
            starts[index] - rects[index].start,
          );
        }
      }

      function paint(moveHandle = true) {
        frame = 0;
        // Scroll moves the original slots without changing their layout order.
        const scrollOffset = scrollParents.reduce(
          (offset, { element, start }) =>
            offset + element[scrollProperty] - start,
          0,
        );
        const offset = Math.max(
          slots[first],
          Math.min(
            pointerPosition - startPosition + scrollOffset,
            slots[last],
          ),
        );
        if (moveHandle) {
          handle.style.transform = transform(offset);
        }
        const next = slots.reduce(
          (nearest, slot, index) =>
            index >= first &&
            index <= last &&
            Math.abs(offset - slot) < Math.abs(offset - slots[nearest])
              ? index
              : nearest,
          from,
        );
        if (next !== destination) {
          destination = next;
          preview(next);
        }
      }

      function onScroll() {
        if (active && !settling && !overExternalTarget && !frame)
          frame = window.requestAnimationFrame(() => paint());
      }

      function onMove(ev: globalThis.PointerEvent) {
        if (ev.pointerId !== pointerId || settling) return;
        // The button is already up but its pointerup never reached us: drop
        // the drag instead of leaving the item stuck to the cursor. WebKit
        // reads the live button state, so a quick release also reports no
        // buttons on the moves queued ahead of its pointerup; give that
        // pointerup a moment to arrive before giving up.
        if (
          ev.type === "pointermove" &&
          ev.pointerType === "mouse" &&
          ev.buttons === 0
        ) {
          if (!lostPointerUpTimer)
            lostPointerUpTimer = setTimeout(
              () => stop(false),
              LOST_POINTERUP_GRACE,
            );
        } else if (ev.type === "pointermove") {
          window.clearTimeout(lostPointerUpTimer);
          lostPointerUpTimer = undefined;
        }
        pointerPosition = ev[coordinate];
        if (!active) {
          if (Math.abs(pointerPosition - startPosition) < 5) return;
          active = true;
          setDraggingId(id);
          handle.setPointerCapture(pointerId);
          restoreSelection = suppressTextSelection();
          setGrabbing(true);
          for (const element of tabs) {
            element.style.transition = transition;
            element.dataset.reordering = "true";
          }
          handle.style.transition = "none";
          handle.dataset.dragging = "true";
        }
        overExternalTarget =
          latest.current.externalDrop?.onMove(id, ev) ?? false;
        if (overExternalTarget) {
          window.cancelAnimationFrame(frame);
          frame = 0;
          preview(from);
          return;
        }
        // Keep the newest position when several input events arrive in one frame.
        if (!frame) frame = window.requestAnimationFrame(() => paint());
      }

      function stop(commit: boolean, event?: globalThis.PointerEvent) {
        if (settling) return;
        window.clearTimeout(lostPointerUpTimer);
        lostPointerUpTimer = undefined;
        if (!active) {
          reset();
          return;
        }
        if (commit && event && latest.current.externalDrop?.onDrop(id, event)) {
          reset();
          return;
        }
        settling = true;
        window.cancelAnimationFrame(frame);
        if (commit) paint(false);
        handle.dataset.settling = "true";
        releasePointer();
        suppressClickUntil.current = performance.now() + duration + 400;
        const to = commit ? destination : from;
        preview(to);
        handle.style.transition = transition;
        handle.style.transform = transform(slots[to]);
        const finish = () => {
          // Clear the preview and commit the order before the next browser paint.
          flushSync(() => {
            reset();
            if (commit && to !== from)
              latest.current.onReorder(moveItem(items, from, to), id);
          });
        };
        finishSettling.current = finish;
        if (duration === 0) finish();
        else {
          // Commit before a new press can change the list, including close buttons.
          window.addEventListener("pointerdown", onNextPointerDown, true);
          finishTimer = setTimeout(finish, duration);
        }
      }

      function onNextPointerDown() {
        finishSettling.current?.();
      }

      function onUp(ev: globalThis.PointerEvent) {
        if (ev.pointerId !== pointerId) return;
        onMove(ev);
        stop(true, ev);
      }
      function onCancel() {
        stop(false);
      }
      function onKey(ev: KeyboardEvent) {
        if (ev.key === "Escape") {
          ev.preventDefault();
          stop(false);
        }
      }

      cleanup.current = reset;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKey);
      window.addEventListener("blur", onCancel);
      window.addEventListener("scroll", onScroll, true);
    },
    [axis],
  );

  const consumeClick = useCallback(
    () => performance.now() < suppressClickUntil.current,
    [],
  );
  return { draggingId, setItemRef, onItemPointerDown, consumeClick };
}
