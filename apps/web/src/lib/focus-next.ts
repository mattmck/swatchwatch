/** How long to wait for a control that is there but still disabled: about a second. */
const MAX_FRAMES = 60;

/**
 * Moves the focus to the first of these that is on the page, when the control that had it is gone. One
 * that is still disabled (its button says "Saving…" until the page has drawn the answer) cannot take the
 * focus yet and is waited for. Focus the user has put somewhere else meanwhile is left there.
 */
export function focusNext(...selectors: string[]): void {
  let frames = 0;
  const attempt = () => {
    const active = document.activeElement;
    // A control that was disabled under the focus has lost it, though the browser may not say so yet.
    if (active && active !== document.body && !active.matches(":disabled")) return;
    const found = selectors.flatMap((selector) => document.querySelector<HTMLElement>(selector) ?? []);
    if (found[0]?.matches(":disabled") && frames < MAX_FRAMES) {
      frames += 1;
      requestAnimationFrame(attempt);
      return;
    }
    found.find((control) => !control.matches(":disabled"))?.focus({ preventScroll: true });
  };
  requestAnimationFrame(attempt);
}
