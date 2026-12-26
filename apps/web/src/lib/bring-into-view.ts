/** Room (px) the start of an opened panel needs at the bottom of the window to count as visible. */
const MIN_VISIBLE_PX = 160;

/** True when the start of an element at `top` (px from the window's top edge) cannot be seen. */
export function startsOutOfView(top: number, viewportHeight: number): boolean {
  return top < 0 || top > viewportHeight - MIN_VISIBLE_PX;
}

/**
 * Scroll to details that a click opened beside, above or below a long list, unless their start is
 * already visible. Pass it as the `ref` of a panel that mounts when it opens.
 */
export function bringIntoView(element: HTMLElement | null): void {
  if (element && startsOutOfView(element.getBoundingClientRect().top, window.innerHeight)) {
    element.scrollIntoView({ block: "start" });
  }
}
