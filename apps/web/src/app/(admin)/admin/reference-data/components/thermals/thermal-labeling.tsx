"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { BadgeCheck, ImageOff } from "lucide-react";
import { toast } from "sonner";
import {
  describeTwoColors,
  twoColors,
  type HexLabelQueueItem,
  type ThermalLabelItem,
  type ThermalLabelListResponse,
  type ThermalLabelState,
} from "swatchwatch-shared";
import { PolishTip } from "@/components/polish-tip";
import { SwatchThumbnail } from "@/components/swatch-thumbnail";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ViewSwitch } from "@/components/view-switch";
import { getHexLabelShade, getThermalLabels, setThermalNoPicture } from "@/lib/api";
import { removeThermal, type ThermalUndo } from "@/lib/thermal-label";
import { cn } from "@/lib/utils";
import { THERMAL_API, ThermalEditor } from "./thermal-editor";
import { ThermalReview } from "./thermal-review";

const EMPTY: Record<ThermalLabelState, string> = {
  todo: "No thermal with a picture is waiting for its second color.",
  "no-picture": "Every thermal has a picture that may show both colors.",
  labeled: "No thermal has a second color yet.",
};

const whenOf = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

/** What was changed last, and the one Undo there is: for the last change only. */
interface LastChange {
  name: string;
  text: string;
  undo: ThermalUndo | null;
}

/**
 * Hex Labeling → Thermals (#1070): what is left to label, most owned first; the labeled ones, to change, remove or
 * check one after another; and those no picture shows in both states.
 */
export function ThermalLabeling() {
  const [state, setState] = useState<ThermalLabelState>("todo");
  const [search, setSearch] = useState("");
  const [reload, setReload] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; list?: ThermalLabelListResponse } | null>(null);
  const [counts, setCounts] = useState<ThermalLabelListResponse["counts"] | null>(null);
  const [open, setOpen] = useState<HexLabelQueueItem | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [review, setReview] = useState<ThermalLabelItem[] | null>(null);
  const [lastChange, setLastChange] = useState<LastChange | null>(null);
  const [undoing, setUndoing] = useState(false);
  const lastChangeRef = useRef<HTMLDivElement>(null);
  // Save is at the end of a long page, and what it did is said at its top.
  // In braces, as in `ThermalEditor`: it can return a promise.
  useEffect(() => {
    if (lastChange) lastChangeRef.current?.scrollIntoView({ block: "nearest" });
  }, [lastChange]);

  const key = `${state}|${search}|${reload}`;
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(
      () =>
        getThermalLabels(state, search).then(
          (list) => {
            if (stale) return;
            setAnswer({ key, list });
            setCounts(list.counts);
          },
          () => !stale && setAnswer({ key })
        ),
      search ? 250 : 0
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [key, search, state]);

  const refresh = () => setReload((value) => value + 1);
  const failed = (title: string) => (error: unknown) =>
    void toast.error(title, { description: error instanceof Error && error.message ? error.message : "Try again." });

  /** Every change of the two colors says so with the one Undo that takes it back. */
  function announce(name: string, what: string, undo: ThermalUndo | null) {
    refresh();
    setLastChange({ name, text: `${name}${what}`, undo });
  }

  async function undoLastChange({ name, undo }: LastChange) {
    if (!undo) return;
    setUndoing(true);
    try {
      await undo();
      // Not over a change that was saved meanwhile.
      setLastChange((now) => (now?.undo === undo ? { name, text: `${name}: undone`, undo: null } : now));
    } catch (error) {
      failed("Undo did not work")(error);
    } finally {
      setUndoing(false);
      refresh();
    }
  }

  async function edit(thermal: ThermalLabelItem) {
    setOpening(thermal.shadeId);
    try {
      setOpen(await getHexLabelShade(thermal.shadeId));
    } catch (error) {
      failed("The polish could not be opened")(error);
    } finally {
      setOpening(null);
    }
  }

  async function remove(thermal: ThermalLabelItem) {
    setOpening(thermal.shadeId);
    try {
      const undo = await removeThermal(THERMAL_API, thermal.shadeId);
      announce(`${thermal.brand} ${thermal.name}`, ": second color removed", undo);
    } catch (error) {
      failed("The second color was not removed")(error);
    } finally {
      setOpening(null);
    }
  }

  async function mark(thermal: Pick<ThermalLabelItem, "shadeId" | "brand" | "name">, marked: boolean) {
    try {
      await setThermalNoPicture(thermal.shadeId, marked);
      setOpen(null);
      announce(
        `${thermal.brand} ${thermal.name}`,
        marked ? ": no picture shows both colors" : " is back in the list",
        () => setThermalNoPicture(thermal.shadeId, !marked)
      );
    } catch (error) {
      failed("Not saved")(error);
    }
  }

  async function startReview() {
    try {
      const { items } = await getThermalLabels("labeled");
      setReview(items.filter((thermal) => !thermal.extraColor?.checkedAt));
    } catch (error) {
      failed("The labels could not be loaded")(error);
    }
  }

  // A line of the page above whatever is open, not a message over it: that one lay on the next polish's Save (#1152).
  const withLastChange = (content: ReactNode) => (
    // An editor that opens leaves room for it at the top of the screen.
    <div className={cn("space-y-4", lastChange && "[--editor-top:9rem]")}>
      <div ref={lastChangeRef} className="scroll-mt-20 flex min-h-11 flex-wrap items-center justify-between gap-x-3 rounded-lg border bg-card py-1 pr-1 pl-3 text-sm not-has-[p:not(:empty)]:sr-only">
        {/* Always there, so that what appears in it is announced. */}
        <p role="status" className="min-w-0 flex-1 break-words">
          {lastChange?.text}
        </p>
        {lastChange?.undo ? (
          <Button type="button" variant="outline" size="sm" disabled={undoing} onClick={() => void undoLastChange(lastChange)}>
            {undoing ? "Undoing…" : "Undo"}
          </Button>
        ) : null}
      </div>
      {content}
    </div>
  );

  if (review) {
    return withLastChange(
      <ThermalReview
        thermals={review}
        onSaved={(name, undo) => announce(name, ": both colors saved", undo)}
        onDone={() => {
          setReview(null);
          refresh();
        }}
      />
    );
  }
  if (open) {
    return withLastChange(
      <ThermalEditor
        key={open.shadeId}
        item={open}
        onCancel={() => setOpen(null)}
        onNoPicture={open.extraColor || state === "no-picture" ? undefined : () => mark(open, true)}
        onSaved={(undo) => {
          setOpen(null);
          announce(`${open.brand} ${open.name}`, ": both colors saved", undo);
        }}
      />
    );
  }

  const list = answer?.key === key ? answer.list : null;
  const unchecked = counts ? counts.labeled - counts.checked : 0;
  const views = (
    [
      ["todo", "To label", counts?.todo],
      ["labeled", "Labeled", counts?.labeled],
      ["no-picture", "No picture", counts?.noPicture],
    ] as const
  ).map(([value, label, count]) => ({ value, label: count === undefined ? label : `${label} (${count})` }));
  return withLastChange(
    <div className="space-y-4" data-testid="thermal-labeling">
      <p className="text-sm text-muted-foreground">
        A thermal polish has one color when cold and another when warm. Pick both on its picture, or from the bottle. Users then
        see the two halves, and Color Search finds the polish by either color.
      </p>
      <ViewSwitch label="Thermals" options={views} value={state} onChange={setState} />
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Search by brand or name"
          placeholder="Brand or name"
          className="w-full sm:w-64"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {state === "labeled" && unchecked > 0 ? (
          <Button type="button" onClick={() => void startReview()}>
            <BadgeCheck /> Check {unchecked} one by one
          </Button>
        ) : null}
      </div>

      {answer?.key !== key ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
      ) : !list ? (
        <div className="space-y-2 py-8 text-center text-sm">
          <p>The thermals could not be loaded.</p>
          <Button type="button" variant="outline" size="sm" onClick={refresh}>
            Try again
          </Button>
        </div>
      ) : list.items.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{search.trim() ? "Nothing matches your search." : EMPTY[state]}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {list.items.map((thermal) => (
            <ThermalRow
              key={thermal.shadeId}
              thermal={thermal}
              state={state}
              busy={opening !== null}
              onEdit={() => void edit(thermal)}
              onRemove={() => void remove(thermal)}
              onPutBack={() => void mark(thermal, false)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function ThermalRow({
  thermal,
  state,
  busy,
  onEdit,
  onRemove,
  onPutBack,
}: {
  thermal: ThermalLabelItem;
  state: ThermalLabelState;
  busy: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onPutBack: () => void;
}) {
  const name = `${thermal.brand} ${thermal.name}`;
  const colors = twoColors({ vendorHex: thermal.displayHex, extraColors: thermal.extraColor && [thermal.extraColor] });
  return (
    <li className="flex flex-wrap items-center gap-3 p-3">
      {thermal.imageUrl ? (
        <SwatchThumbnail src={thermal.imageUrl} displaySize={64} alt="" className="size-16 shrink-0 rounded-md object-cover" />
      ) : (
        <span className="flex size-16 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <ImageOff aria-hidden className="size-5" />
        </span>
      )}
      <PolishTip hex={thermal.displayHex} colors={colors} size="lg" />
      <div className="min-w-0 flex-1 basis-40 text-sm">
        <p className="text-muted-foreground">{thermal.brand}</p>
        <p className="font-medium">{thermal.name}</p>
        {colors ? <p>{describeTwoColors(colors)}</p> : null}
        {thermal.nearlySame ? (
          <p>Its two colors are now nearly the same, so users see one: the first color has changed since. Pick them again.</p>
        ) : null}
        <p className="text-muted-foreground">
          {thermal.owners === 0 ? "Nobody owns it" : `Owned by ${thermal.owners}`}
          {state === "no-picture"
            ? thermal.imageCount === 0
              ? " · no pictures"
              : " · marked: no picture shows both colors"
            : ` · ${thermal.imageCount} ${thermal.imageCount === 1 ? "picture" : "pictures"}`}
          {state === "labeled"
            ? thermal.extraColor?.checkedAt
              ? ` · checked ${whenOf(thermal.extraColor.checkedAt)} by ${thermal.extraColor.checkedBy ?? "a former admin"}`
              : " · not checked"
            : null}
        </p>
      </div>
      <div className="flex gap-2">
        {state !== "labeled" ? (
          <Button type="button" size="sm" disabled={busy} aria-label={`Label ${name}`} onClick={onEdit}>
            Label
          </Button>
        ) : null}
        {state === "labeled" ? (
          <>
            <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={`Change ${name}`} onClick={onEdit}>
              Change
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={`Remove the second color of ${name}`} onClick={onRemove}>
              Remove
            </Button>
          </>
        ) : null}
        {thermal.markedNoPicture && state === "no-picture" ? (
          <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={`Put ${name} back in the list`} onClick={onPutBack}>
            Put back
          </Button>
        ) : null}
      </div>
    </li>
  );
}
