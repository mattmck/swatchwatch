import { toast } from "sonner";

/** The message about each polish that was shown last. */
const shown = new Map<string, string | number>();

/**
 * One message with an Undo per polish (#1133). An Undo is refused once the polish was changed again, so a newer
 * change takes the older message away; otherwise that one would speak of a change "somewhere else" that the user
 * made here. `show` returns the id of the new message.
 */
export function showPolishToast(polishId: string, show: () => string | number): void {
  const earlier = shown.get(polishId);
  if (earlier !== undefined) toast.dismiss(earlier);
  shown.set(polishId, show());
}
