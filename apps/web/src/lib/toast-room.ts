/**
 * How far a dialog keeps from the top and the bottom of the screen for the toasts there, so that no toast
 * covers a control of it (#1042). Both are said beyond the margin a dialog has anyway.
 */
export interface ToastRoom {
  top: number;
  bottom: number;
}

export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export const NO_ROOM: ToastRoom = { top: 0, bottom: 0 };

/** Between a dialog and a toast. */
const GAP = 8;
/** `DialogContent` stays this far from the edges of the screen. */
const MARGIN = 16;

/**
 * The room the dialog needs now. It never gets smaller while the dialog is open: giving it back as the
 * toast goes would move the button that somebody is about to press.
 */
export function roomForToasts(dialog: Box, toasts: readonly Box[], screenHeight: number, room: ToastRoom): ToastRoom {
  let { top, bottom } = room;
  for (const toast of toasts) {
    const beside = toast.right <= dialog.left || toast.left >= dialog.right;
    if (beside || toast.bottom <= dialog.top || toast.top >= dialog.bottom) continue;
    // From whichever end of the screen it is at.
    if (toast.top + toast.bottom > screenHeight) bottom = Math.max(bottom, screenHeight - toast.top + GAP - MARGIN);
    else top = Math.max(top, toast.bottom + GAP - MARGIN);
  }
  return top === room.top && bottom === room.bottom ? room : { top, bottom };
}
