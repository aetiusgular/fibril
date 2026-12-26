import { NativePopupHost } from "./NativePopupHost";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { GlassBackdrop } from "../../app/shell/GlassBackdrop";
import { LAYER } from "../lib/layers";
import { trackPopover } from "../lib/openPopovers";
import {
  placePopover,
  type AnchorRect,
  type PopoverAlign,
  type PopoverPosition,
  type PopoverSide,
} from "../lib/popover";

/**
 * A trigger element, a live ref to one, a rect already in viewport
 * coordinates, or a bare point for context menus.
 */
export type PopoverAnchor =
  | HTMLElement
  | { current: HTMLElement | null }
  | DOMRect
  | { x: number; y: number }
  | null;

export type PopoverDismissReason = "outside" | "escape";

type Props = Omit<ComponentPropsWithoutRef<"div">, "style"> & {
  anchor: PopoverAnchor;
  side?: PopoverSide;
  align?: PopoverAlign;
  gap?: number;
  padding?: number;
  width?: number;
  minHeight?: number;
  maxHeight?: number;
  /** Defaults to true. Disable for intrinsic-height surfaces like context menus. */
  constrainHeight?: boolean;
  /** Defaults to `LAYER.popover`; a flyout off an open popover wants higher. */
  layer?: number;
  /** Drops the glass frame and keeps only placement and the content animation. */
  bare?: boolean;
  /** Corner radius of the glass frame. Defaults to `rounded-xl`. */
  rounded?: string;
  style?: CSSProperties;
  autoFocus?: boolean;
  /** Wiring this in hands Popover the outside-click and Escape handling. */
  onDismiss?: (reason: PopoverDismissReason) => void;
  dismissOnEscape?: boolean;
  /** A pointer landing inside anything matching this selector is not outside. */
  ignore?: string;
  ref?: Ref<HTMLDivElement>;
};

/**
 * Set by a modal dialog, so popovers opened from its controls float above it
 * and Escape closes them rather than the dialog.
 */
export const InDialog = createContext(false);

/**
 * Set around a popover that belongs to an open menu: the layer it takes. It
 * opens to the right of its anchor (left without room there), whatever side it
 * asks for, so the same surface can hang off a button or off a menu's row.
 */
export const PopoverBeside = createContext<number | null>(null);

/** Lifts a layer above the dialog it opened from, keeping submenus on top. */
function dialogLayer(layer: number | undefined, inDialog: boolean): number {
  if (!inDialog) return layer ?? LAYER.popover;
  if (layer != null && layer >= LAYER.dialog) return layer;
  return (
    LAYER.dialogPopover + Math.max(0, (layer ?? LAYER.popover) - LAYER.popover)
  );
}

/** Past the padding of the menu that the anchor row stands in. */
const BESIDE_GAP = 10;

const FRAME = "isolate overflow-hidden border border-content/10 shadow-xl";

/** Which corner the open animation grows from, so it reads as anchored. */
function origin(side: PopoverSide, align: PopoverAlign): string {
  const near = align === "start" ? "0%" : align === "end" ? "100%" : "50%";
  if (side === "bottom") return `${near} 0%`;
  if (side === "top") return `${near} 100%`;
  return side === "right" ? `0% ${near}` : `100% ${near}`;
}

function anchorElement(anchor: PopoverAnchor): HTMLElement | null {
  if (!anchor) return null;
  if (anchor instanceof HTMLElement) return anchor;
  return "current" in anchor ? anchor.current : null;
}

function toRect(rect: DOMRect | AnchorRect): AnchorRect {
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

function anchorRect(anchor: PopoverAnchor): AnchorRect | null {
  if (!anchor) return null;
  if (anchor instanceof HTMLElement) {
    return toRect(anchor.getBoundingClientRect());
  }
  if ("current" in anchor) {
    const el = anchor.current;
    return el ? toRect(el.getBoundingClientRect()) : null;
  }
  if ("width" in anchor) return toRect(anchor);
  const { x, y } = anchor;
  return { left: x, top: y, right: x, bottom: y, width: 0, height: 0 };
}

/** Points and rects are fresh objects every render; elements keep identity. */
function anchorKey(anchor: PopoverAnchor): unknown {
  if (!anchor || anchor instanceof HTMLElement || "current" in anchor) {
    return anchor;
  }
  if ("width" in anchor) {
    return `${anchor.left}:${anchor.top}:${anchor.width}:${anchor.height}`;
  }
  return `${anchor.x}:${anchor.y}`;
}

function samePosition(a: PopoverPosition | null, b: PopoverPosition): boolean {
  return (
    a != null &&
    a.side === b.side &&
    a.left === b.left &&
    a.top === b.top &&
    a.bottom === b.bottom &&
    a.width === b.width &&
    a.maxHeight === b.maxHeight
  );
}

/**
 * A menu, dropdown, or flyout that escapes its pane: portalled to the body so
 * no local stacking context can paint over it, placed against its anchor with
 * viewport flipping, and animated in from the anchored edge.
 */
export function Popover(props: Props) {
  const host = useContext(NativePopupHost);
  return host ? (
    <NativePopover {...props} host={host} />
  ) : (
    <WebPopover {...props} />
  );
}

function NativePopover({
  host,
  children,
  className,
  maxHeight,
  onDismiss,
  ignore,
  ref,
  style,
  autoFocus,
  dismissOnEscape = true,
  ...props
}: Props & { host: HTMLElement }) {
  const surface = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (autoFocus) surface.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  useEffect(() => {
    if (!onDismiss) return;
    const key = (event: KeyboardEvent) => {
      if (!dismissOnEscape || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onDismiss("escape");
    };
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (
        !(target instanceof Element) ||
        surface.current?.contains(target) ||
        (ignore && target.closest(ignore))
      )
        return;
      onDismiss("outside");
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", outside);
    };
  }, [onDismiss, dismissOnEscape, ignore]);
  // These position the ordinary web popover; the OS positions this surface.
  const {
    anchor: _anchor,
    side: _side,
    align: _align,
    gap: _gap,
    padding: _padding,
    width: _width,
    minHeight: _minHeight,
    constrainHeight: _constrainHeight,
    layer: _layer,
    bare: _bare,
    rounded: _rounded,
    ...rest
  } = props;
  return createPortal(
    <div
      {...rest}
      ref={(el) => {
        surface.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      style={{ maxHeight: maxHeight ?? 400, ...style }}
      className={`relative w-full outline-none ${className ?? ""}`}
    >
      {children}
    </div>,
    host,
  );
}

function WebPopover({
  anchor,
  side: askedSide = "bottom",
  align: askedAlign = "start",
  gap: askedGap,
  padding,
  width,
  minHeight,
  maxHeight,
  constrainHeight = true,
  layer: requestedLayer,
  bare = false,
  rounded = "rounded-xl",
  className,
  style,
  autoFocus = false,
  onDismiss,
  dismissOnEscape = true,
  ignore,
  ref,
  children,
  ...rest
}: Props) {
  const inDialog = useContext(InDialog);
  const beside = useContext(PopoverBeside);
  const side = beside === null ? askedSide : "right";
  const align = beside === null ? askedAlign : "start";
  const gap = beside === null ? askedGap : BESIDE_GAP;
  const layer = dialogLayer(beside ?? requestedLayer, inDialog);
  const frame = useRef<HTMLDivElement | null>(null);
  const surface = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<PopoverPosition | null>(null);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const key = anchorKey(anchor);

  const place = useCallback(() => {
    const el = frame.current;
    const rect = anchorRect(anchorRef.current);
    if (!el || !rect) return;
    const next = placePopover(
      rect,
      {
        width: el.offsetWidth,
        // Beside a row it is cut at the window's edge, so what came in later
        // counts too, and the surface moves up for it.
        height: beside === null ? el.offsetHeight : Math.max(el.offsetHeight, (surface.current?.scrollHeight ?? 0) + (bare ? 0 : 2)),
      },
      { width: window.innerWidth, height: window.innerHeight },
      { side, align, gap, padding, width, minHeight, maxHeight },
    );
    setPosition((prev) => (samePosition(prev, next) ? prev : next));
    // `key` stands in for the anchor, which is read through a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, side, align, gap, padding, width, minHeight, maxHeight, beside, bare]);

  useLayoutEffect(() => {
    place();
    // Content that lands after open — a branch list, a filtered menu — resizes
    // the surface, and a top-anchored menu has to be measured again to sit
    // above its trigger rather than drift over it.
    const observer = new ResizeObserver(place);
    if (frame.current) observer.observe(frame.current);
    // The frame keeps its size once it is cut, the parts inside it do not.
    if (beside !== null) for (const part of surface.current?.children ?? []) observer.observe(part);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    // The menu it stands beside may still be growing into place.
    if (beside !== null) window.addEventListener("animationend", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("animationend", place, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [place, beside]);

  useEffect(() => {
    if (autoFocus) surface.current?.focus();
  }, [autoFocus]);

  const dismissable = onDismiss != null;
  useEffect(
    () =>
      dismissable
        ? trackPopover(() => dismissRef.current?.("outside"))
        : undefined,
    [dismissable],
  );

  useEffect(() => {
    if (!onDismiss) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (frame.current?.contains(target)) return;
      if (anchorElement(anchorRef.current)?.contains(target)) return;
      const el =
        target instanceof Element ? target : (target.parentElement ?? null);
      if (ignore && el?.closest(ignore)) return;
      // Choosing a file for something in this popover is not leaving it.
      if (!inDialog && el?.closest("[data-files-window]")) return;
      dismissRef.current?.("outside");
    };
    const onKey = (event: KeyboardEvent) => {
      if (!dismissOnEscape || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      dismissRef.current?.("escape");
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onDismiss, dismissOnEscape, ignore, inDialog]);

  // The first pass measures the surface off to the side; the layout effect
  // lands it before the browser paints.
  const placed: CSSProperties = position
    ? {
        position: "fixed",
        left: position.left,
        top: position.top,
        bottom: position.bottom,
        width: position.width,
        ...(constrainHeight ? { maxHeight: position.maxHeight } : {}),
      }
    : {
        position: "fixed",
        left: 0,
        top: 0,
        width,
        ...(constrainHeight
          ? { maxHeight: maxHeight ?? "calc(100vh - 16px)" }
          : {}),
        // Not `visibility: hidden`: a browser ignores focus() on a hidden
        // element, so `autoFocus` inside a menu would do nothing.
        opacity: 0,
        pointerEvents: "none",
      };

  // Keep the backdrop-filter on a stable frame. WebKit can briefly paint a
  // stale backdrop when the same composited element is transformed and then
  // invalidated by a child hover. Only this unblurred content layer moves.
  const frameInset = bare ? 0 : 2;
  const contentMaxHeight = constrainHeight
    ? position
      ? Math.max(0, position.maxHeight - frameInset)
      : maxHeight != null
        ? Math.max(0, maxHeight - frameInset)
        : `calc(100vh - ${16 + frameInset}px)`
    : undefined;

  return createPortal(
    <div
      ref={frame}
      data-popover-side={position?.side ?? side}
      data-dialog-popover={inDialog || undefined}
      style={{ ...placed, zIndex: layer }}
      className={bare ? undefined : `${FRAME} ${rounded}`}
    >
      {bare ? null : <GlassBackdrop />}
      <div
        {...rest}
        ref={(el) => {
          surface.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        data-popover-side={position?.side ?? side}
        style={{
          ...(contentMaxHeight != null ? { maxHeight: contentMaxHeight } : {}),
          transformOrigin: origin(position?.side ?? side, align),
          ...style,
        }}
        className={`${position ? "popover-open " : ""}relative z-[1] outline-none ${
          // What does not fit the window scrolls. The frame would cut it off.
          bare || !constrainHeight || className?.includes("overflow-") ? "" : "overflow-y-auto overscroll-contain "
        }${className ?? ""}`}
      >
        <PopoverBeside.Provider value={null}>{children}</PopoverBeside.Provider>
      </div>
    </div>,
    document.body,
  );
}
