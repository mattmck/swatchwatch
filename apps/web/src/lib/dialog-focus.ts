/**
 * Where keyboard focus goes when a dialog closes. Radix returns it only to a `DialogTrigger`, and
 * nearly every dialog here is opened by state (a menu item, a card's button, a URL), so
 * `components/ui/dialog.tsx` remembers the control that opened it instead.
 */

const CONTROLS = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';
/** Neighbours are looked for in the opener's own part of the page. */
const REGIONS = "[role=dialog], main, header, nav, aside";
const CLOSED_DIALOG = '[role=dialog][data-state="closed"]';

/**
 * The control used last. Safari does not focus a button that is clicked but the nearest thing around it
 * that takes focus (a tab panel, a dialog, or nothing), and a button that is disabled loses the focus.
 */
let lastUsed: HTMLElement | null = null;

/** A menu is gone by the time the dialog closes: the button that opened the menu stands for its items. */
function outsideMenu(element: HTMLElement): HTMLElement {
  let control = element;
  for (let menu = control.closest("[role=menu]"); menu; menu = control.closest("[role=menu]")) {
    const trigger = document.getElementById(menu.getAttribute("aria-labelledby") ?? "");
    if (!trigger) break;
    control = trigger;
  }
  return control;
}

if (typeof document !== "undefined") {
  // Enter and Space on a control are clicks too.
  document.addEventListener(
    "click",
    (event) => {
      const control = event.target instanceof Element ? event.target.closest<HTMLElement>(`${CONTROLS}, [role=menuitem]`) : null;
      if (control) lastUsed = outsideMenu(control);
    },
    true
  );
}

/** The control that opened a dialog, and what was around it in case it is gone by the time the dialog closes. */
export interface DialogOpener {
  control: HTMLElement;
  /** The other controls of its region: those that share the smallest box with it first, and in a box those after it. */
  neighbours: HTMLElement[];
}

/** Call it before focus moves into the dialog, so while the dialog renders. Null when the page opened the dialog by itself. */
export function findDialogOpener(): DialogOpener | null {
  const active = document.activeElement;
  const usedInside = lastUsed?.isConnected && (!active || active.contains(lastUsed));
  const control =
    usedInside || !(active instanceof HTMLElement) || active === document.body || active.id === "main-content"
      ? lastUsed
      : outsideMenu(active);
  if (!control?.isConnected) return null;
  const region = control.closest(REGIONS) ?? document.body;
  const others = [...region.querySelectorAll<HTMLElement>(CONTROLS)].filter((other) => other !== control);
  const isAfter = (other: Node) => control.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING;
  const inOrder = [...others.filter(isAfter), ...others.filter((other) => !isAfter(other)).reverse()];
  const neighbours = new Set<HTMLElement>();
  for (let box = control.parentElement; box; box = box === region ? null : box.parentElement) {
    for (const other of inOrder) if (box.contains(other)) neighbours.add(other);
  }
  return { control, neighbours: [...neighbours] };
}

function canTakeFocus(element: HTMLElement): boolean {
  return (
    element.isConnected &&
    !element.matches(":disabled") &&
    element.getClientRects().length > 0 &&
    !element.closest(CLOSED_DIALOG)
  );
}

/**
 * Puts focus back on the opener, else on the nearest of its neighbours that is still there, else on
 * the page's content. Leaves it alone when the page has already moved it somewhere itself.
 */
export function restoreDialogFocus(opener: DialogOpener | null): void {
  const active = document.activeElement;
  // A message is no place the page chose: it can have the focus over an open dialog, and Escape there closes the dialog.
  const isOnMessage = active?.closest("[data-sonner-toaster]") != null;
  if (active instanceof HTMLElement && active !== document.body && !isOnMessage && canTakeFocus(active)) return;
  const target = opener && [opener.control, ...opener.neighbours].find(canTakeFocus);
  // A dialog that is still open, or closing, handles its own.
  if (!target && document.querySelector("[role=dialog]")) return;
  (target ?? document.getElementById("main-content"))?.focus({ preventScroll: true });
}
