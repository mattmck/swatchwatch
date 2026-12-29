"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { FinishType, Polish } from "swatchwatch-shared";
import { isEstimatedDisplayHex, resolveDisplayHex, resolveShownOwnFinishes, shownCollection } from "swatchwatch-shared";
import { PolishSwatch } from "@/components/polish-tip";
import { RetryNotice } from "@/components/retry-notice";
import { Button } from "@/components/ui/button";
import { getPolish, suggestCatalogPolishes, type CatalogSuggestion, type CatalogSuggestions } from "@/lib/api";
import { resolveFinishLabel } from "@/lib/finish-options";
import { POLISH_STATUS_LABELS } from "@/lib/inventory-status";
import { loadErrorMessage } from "@/lib/offline";
import { cn } from "@/lib/utils";

const LIST_ID = "catalog-suggestions";
const optionId = (index: number) => `${LIST_ID}-${index}`;
/** Long enough that a word typed at a normal pace is one search. */
const DEBOUNCE_MS = 250;
const MIN_NAME_LENGTH = 2;

/**
 * Catalog polishes for the typed brand and name. A search starts when the typing pauses and is
 * cancelled as soon as the text changes, so an older answer never replaces a newer one. Both inputs
 * are comboboxes of one list (`comboboxProps`): arrow keys move, Enter chooses, Escape closes.
 */
export function useCatalogSuggestions(options: {
  brand: string;
  name: string;
  enabled: boolean;
  onPick: (polish: Polish) => void;
}) {
  const { onPick } = options;
  const brand = options.brand.trim();
  const name = options.name.trim();
  const key = options.enabled && name.length >= MIN_NAME_LENGTH ? JSON.stringify([brand, name]) : null;

  const [answer, setAnswer] = useState<{ key: string; found: CatalogSuggestions | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  // The text the user closed the list for; typing on opens it again.
  const [closedFor, setClosedFor] = useState<string | null>(null);
  // The highlighted row, of the very list it was highlighted in: another list starts without one.
  const [active, setActive] = useState<{ key: string | null; list: CatalogSuggestions | null; index: number }>({ key, list: null, index: -1 });
  const [picking, setPicking] = useState<{ id: string; key: string | null; error: string | null } | null>(null);
  // Counts what outdates a pick that is still loading: newer text, a closed list, another pick.
  const pickTurn = useRef(0);

  useEffect(() => {
    if (key === null) return;
    const [searchBrand, searchName] = JSON.parse(key) as [string, string];
    const request = new AbortController();
    const timer = setTimeout(() => {
      suggestCatalogPolishes({ brand: searchBrand, name: searchName }, request.signal)
        .then((found) => {
          if (!request.signal.aborted) setAnswer({ key, found });
        })
        .catch(() => {
          if (!request.signal.aborted) setAnswer({ key, found: null });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [key, attempt]);

  useEffect(
    () => () => {
      pickTurn.current += 1;
    },
    [key]
  );

  const current = key !== null && answer?.key === key ? answer : null;
  const searching = key !== null && !current;
  const failed = current !== null && current.found === null;
  // While a new search runs, the last list stays in place instead of flickering away.
  const found = key !== null ? (answer?.found ?? null) : null;
  const closed = key !== null && closedFor === key;
  const suggestions = !closed && !failed ? (found?.suggestions ?? []) : [];
  const open = suggestions.length > 0;
  const activeIndex = open && active.key === key && active.list === found ? active.index : -1;

  async function pick(suggestion: CatalogSuggestion) {
    const turn = ++pickTurn.current;
    if (suggestion.polish) {
      setPicking(null);
      onPick(suggestion.polish);
      return;
    }
    // A close spelling comes without its color and without the user's own status.
    setPicking({ id: suggestion.id, key, error: null });
    try {
      const polish = await getPolish(suggestion.id);
      if (turn !== pickTurn.current) return;
      setPicking(null);
      onPick(polish);
    } catch (error) {
      if (turn !== pickTurn.current) return;
      setPicking({ id: suggestion.id, key, error: loadErrorMessage(error, "That polish could not be loaded. Try again.") });
    }
  }

  function close() {
    pickTurn.current += 1;
    setPicking(null);
    setClosedFor(key);
    setActive({ key, list: null, index: -1 });
  }

  /** The list's last row is "None of these". */
  function choose(index: number) {
    if (index < suggestions.length) void pick(suggestions[index]);
    else close();
  }

  function highlight(index: number) {
    setActive({ key, list: found, index });
    document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // The keys belong to the input method while it composes a character.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (closed) setClosedFor(null);
      if (!open) return;
      event.preventDefault();
      const count = suggestions.length + 1;
      if (event.key === "ArrowDown") highlight((activeIndex + 1) % count);
      else highlight(activeIndex <= 0 ? count - 1 : activeIndex - 1);
    } else if (event.key === "Enter" && open && activeIndex >= 0) {
      event.preventDefault();
      choose(activeIndex);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      close();
    }
  }

  return {
    comboboxProps: {
      role: "combobox",
      "aria-expanded": open,
      "aria-controls": open ? LIST_ID : undefined,
      "aria-autocomplete": "list",
      "aria-activedescendant": activeIndex >= 0 ? optionId(activeIndex) : undefined,
      onKeyDown,
    } as const,
    list: {
      suggestions,
      total: found?.total ?? 0,
      similar: found?.similar ?? false,
      searching,
      failed,
      closed: closed && (found?.suggestions.length ?? 0) > 0,
      nothing: current?.found?.suggestions.length === 0,
      activeIndex,
      picking: picking?.key === key ? picking : null,
      choose,
      reopen: () => setClosedFor(null),
      retry: () => {
        setAnswer(null);
        setAttempt((value) => value + 1);
      },
    },
  };
}

type SuggestionList = ReturnType<typeof useCatalogSuggestions>["list"];

/** The list under Brand and Name, with what it is doing when there is nothing to choose. */
export function CatalogSuggestionList({ list, finishTypes }: { list: SuggestionList; finishTypes: readonly FinishType[] }) {
  const { suggestions, searching } = list;
  const open = suggestions.length > 0;
  const more = list.total - suggestions.length;
  const heading = list.similar ? "Did you mean one of these?" : "Is it one of these?";

  const status = open
    ? `${suggestions.length === 1 ? "1 catalog polish" : `${suggestions.length} catalog polishes`} to choose from. Use the down arrow key to choose.`
    : searching
      ? "Searching the catalog…"
      : list.nothing
        ? "Nothing in the catalog matches."
        : "";

  return (
    <div data-testid="catalog-suggestions" aria-busy={searching}>
      <p role="status" className="sr-only">
        {status}
      </p>
      {list.failed && (
        <RetryNotice
          message="The catalog could not be searched. You can still fill in the polish yourself."
          onRetry={list.retry}
          busy={searching}
        />
      )}
      {open && (
        <div className="rounded-lg border bg-muted/30">
          <p aria-hidden="true" className="flex justify-between gap-2 px-3 pt-2 text-xs font-medium text-muted-foreground">
            {heading}
            {searching && <span>Searching…</span>}
          </p>
          <ul id={LIST_ID} role="listbox" aria-label="Matching catalog polishes" className="p-1">
            {suggestions.map((suggestion, index) => (
              <SuggestionOption
                key={suggestion.id}
                suggestion={suggestion}
                index={index}
                active={index === list.activeIndex}
                loading={list.picking?.id === suggestion.id && list.picking.error === null}
                finishTypes={finishTypes}
                onChoose={list.choose}
              />
            ))}
            <li
              id={optionId(suggestions.length)}
              role="option"
              aria-selected={list.activeIndex === suggestions.length}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => list.choose(suggestions.length)}
              className={cn(
                "flex min-h-11 cursor-pointer items-center rounded-md px-2 py-1.5 text-sm font-medium text-primary hover:bg-accent",
                list.activeIndex === suggestions.length && "bg-accent ring-2 ring-ring"
              )}
            >
              Not listed? Add my own polish
            </li>
          </ul>
          {more > 0 && (
            <p className="px-3 pb-2 text-xs text-muted-foreground">
              {more.toLocaleString("en-US")} more {more === 1 ? "match" : "matches"}. Type more of the name to find yours.
            </p>
          )}
        </div>
      )}
      {list.picking?.error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {list.picking.error}
        </p>
      )}
      {!open && !list.failed && searching && (
        <p aria-hidden="true" className="text-sm text-muted-foreground">
          Searching the catalog…
        </p>
      )}
      {!open && list.nothing && (
        <p aria-hidden="true" className="text-sm text-muted-foreground">
          Nothing in the catalog matches. Fill in the rest to add your own polish.
        </p>
      )}
      {list.closed && (
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          You are adding your own polish.
          <Button type="button" variant="link" size="sm" className="px-0" onClick={list.reopen}>
            Show the catalog matches
          </Button>
        </p>
      )}
    </div>
  );
}

function SuggestionOption({
  suggestion,
  index,
  active,
  loading,
  finishTypes,
  onChoose,
}: {
  suggestion: CatalogSuggestion;
  index: number;
  active: boolean;
  loading: boolean;
  finishTypes: readonly FinishType[];
  onChoose: (index: number) => void;
}) {
  const { polish } = suggestion;
  const hex = polish && resolveDisplayHex(polish);
  const details = [
    ...resolveShownOwnFinishes(suggestion).map((finish) => resolveFinishLabel(finish, finishTypes)),
    shownCollection(suggestion),
    hex && isEstimatedDisplayHex(polish) ? "color guessed from the name" : null,
  ].filter(Boolean);
  return (
    <li
      id={optionId(index)}
      role="option"
      aria-selected={active}
      // Keep the focus in the field, so the keyboard stays up and the list stays open.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onChoose(index)}
      className={cn(
        "flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-accent",
        active && "bg-accent ring-2 ring-ring"
      )}
    >
      {polish && hex && <PolishSwatch polish={polish} size="sm" decorative />}
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-medium">
          {suggestion.brand} {suggestion.name}
        </span>
        {details.length > 0 && <span className="block break-words text-xs text-muted-foreground">{details.join(" · ")}</span>}
      </span>
      {(loading || polish?.status) && (
        <span className="shrink-0 text-xs font-medium text-muted-foreground">
          {loading ? "Loading…" : POLISH_STATUS_LABELS[polish!.status!]}
        </span>
      )}
    </li>
  );
}
