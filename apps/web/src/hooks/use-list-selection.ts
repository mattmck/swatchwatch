"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { emptySelection, selectionClearedText, type Selection } from "swatchwatch-shared";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { safeSessionStorage } from "@/lib/add-guard";
import { backSteps } from "@/lib/back-step";
import { readDeviceAccount } from "@/lib/device-account";
import { createListSelections } from "@/lib/list-selections";
import { safeLocalStorage } from "@/lib/sticky-hints-store";

const selections = createListSelections(safeSessionStorage, () => readDeviceAccount(safeLocalStorage()));

/** Tick these on a list (`selectionListKey`) before going to it. */
export const rememberTicks = selections.write;

const CLEARED_TOAST = "selection-cleared";
const UNDO_TOAST_MS = 8000;

interface State {
  list: string;
  selecting: boolean;
  selection: Selection;
}

interface ListSelectionOptions {
  /** Names the list on screen; the same one again has what was ticked on it. */
  list: string;
  /** Whether rows of this list can be ticked at all. */
  selectable: boolean;
  /** Whether there is a select mode for this user; null while that is not known. */
  enabled: boolean | null;
  max: number;
  /** Undo from another list: brings the one named on screen again. */
  showList: (list: string) => void;
  /** The user ended it here, without going to another list. */
  onEnd: () => void;
}

/**
 * Select mode of a list (#1117): which rows are ticked, and every way out of it. It ends with its button (`stop`),
 * Escape, the phone's Back and by going to a list that has nothing to tick; whatever is ticked then can be had
 * back with Undo. A filter of the same rows (a search, a place) keeps it. It survives another page and a reload:
 * the list it was made on has it again.
 */
export function useListSelection({ list, selectable, enabled, max, showList, onEnd }: ListSelectionOptions) {
  const nothing = (of: string): State => ({ list: of, selecting: false, selection: emptySelection(max) });
  const left = (of: string): State => {
    const ids = selections.read(of).slice(0, max);
    return { list: of, selecting: ids.length > 0, selection: { ids, max } };
  };
  const [state, setState] = useState(() => left(list));
  /** What the mode ended with, to be said and offered back. */
  const [ended, setEnded] = useState<State | null>(null);
  if (state.list !== list) {
    if (state.selecting && selectable) {
      setState({ ...state, list });
    } else {
      if (state.selecting && enabled) setEnded(state);
      setState(selectable ? left(list) : nothing(list));
    }
  }
  const selecting = state.selecting && enabled === true && selectable;

  function end() {
    setEnded(state);
    setState(nothing(list));
    onEnd();
  }

  const undo = useRef<(was: State) => void>(() => undefined);
  useEffect(() => {
    undo.current = (was) => {
      setEnded(null);
      setState(was);
      if (was.list !== list) showList(was.list);
    };
  });
  useEffect(() => {
    if (!ended || ended.selection.ids.length === 0) return;
    toast("Selection cleared", {
      id: CLEARED_TOAST,
      description: selectionClearedText(ended.selection.ids.length),
      duration: UNDO_TOAST_MS,
      action: { label: "Undo", onClick: () => undo.current(ended) },
    });
  }, [ended]);
  // Its Undo is for this page.
  useEffect(() => () => void toast.dismiss(CLEARED_TOAST), []);

  /** The list whose ticks were written last: they move along when a filter makes it another list. */
  const written = useRef<string | null>(null);
  useEffect(() => {
    if (enabled === null) return;
    if (written.current !== null && written.current !== state.list) selections.write(written.current, []);
    selections.write(state.list, selecting ? state.selection.ids : []);
    written.current = selecting ? state.list : null;
  }, [enabled, selecting, state.list, state.selection]);

  useBackToClose(selecting, () => {
    end();
    return true;
  });
  useStayWhereItWas(selecting);

  const onEscape = useRef(end);
  useEffect(() => {
    onEscape.current = end;
  });
  useEffect(() => {
    if (!selecting) return;
    const listener = (event: KeyboardEvent) => {
      // A dialog or a menu that it closed has taken it, and one that stayed open wants it too.
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector("[role=dialog], [role=menu], [role=listbox]")) return;
      onEscape.current();
    };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [selecting]);

  return {
    selecting,
    selection: state.selection,
    setSelection: (change: (current: Selection) => Selection) =>
      setState((current) => ({ ...current, selection: change(current.selection) })),
    start() {
      toast.dismiss(CLEARED_TOAST);
      setEnded(null);
      setState({ list, selecting: true, selection: emptySelection(max) });
    },
    stop: end,
  };
}

/**
 * The end of the mode is a step back in the history (`lib/back-step.ts`), and the browser then scrolls to where the
 * page was when the mode began. The user is where the last tick was, and stays there.
 */
function useStayWhereItWas(selecting: boolean) {
  useEffect(() => {
    if (!selecting) return;
    const page = window.location.pathname;
    let top = window.scrollY;
    const onScroll = () => void (top = window.scrollY);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      const back = () => {
        if (window.location.pathname === page) window.scrollTo({ top, behavior: "instant" });
      };
      backSteps.whenClosed(() => requestAnimationFrame(back));
    };
  }, [selecting]);
}
