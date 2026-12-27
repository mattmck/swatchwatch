/**
 * Moves the focus to the first of these that is on the page, when the control that had it is gone.
 * Focus the user has put somewhere else meanwhile is left there.
 */
export function focusNext(...selectors: string[]): void {
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (active && active !== document.body) return;
    for (const selector of selectors) {
      const next = document.querySelector<HTMLElement>(selector);
      if (!next) continue;
      next.focus({ preventScroll: true });
      return;
    }
  });
}
