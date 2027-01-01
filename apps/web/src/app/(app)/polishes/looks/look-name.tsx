"use client";

import { useRef, useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { MAX_LOOK_NAME_LENGTH, normalizeLookName } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SavedLook } from "@/lib/looks-saved";
import { templateNameOf } from "@/lib/saved-look-view";

/**
 * A saved look's name, with a way to change it in place. Left empty, the look goes by its own title
 * again. The name is for its owner only: a shared look keeps its title.
 */
export function LookName({ look, onRename }: { look: SavedLook; onRename: (name: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pencil = useRef<HTMLButtonElement>(null);
  const title = templateNameOf(look);

  /** Back to the name, with the focus where it was. */
  function close() {
    setDraft(null);
    requestAnimationFrame(() => pencil.current?.focus());
  }

  if (draft === null) {
    return (
      <div className="flex min-w-0 items-center justify-between gap-1">
        <h2 className="heading-card min-w-0 break-words">{look.name}</h2>
        <Button asChild size="icon-sm" variant="ghost" className="shrink-0">
          <button ref={pencil} type="button" aria-label={`Rename ${look.name}`} onClick={() => setDraft(look.name === title ? "" : look.name)}>
            <Pencil className="size-4" aria-hidden />
          </button>
        </Button>
      </div>
    );
  }

  return (
    <form
      className="space-y-2"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const name = normalizeLookName(draft) ?? title;
        if (name === look.name) return close();
        setBusy(true);
        const renamed = await onRename(name);
        setBusy(false);
        if (renamed) close();
      }}
    >
      <Input
        autoFocus
        value={draft}
        maxLength={MAX_LOOK_NAME_LENGTH}
        placeholder={title}
        aria-label={`Name for ${look.name}`}
        // Not `disabled` while it saves: the focus would be lost, and a failed save keeps the form open.
        readOnly={busy}
        className="pointer-coarse:min-h-11"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !busy) close();
        }}
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" aria-disabled={busy}>
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Save name
        </Button>
        <Button type="button" size="sm" variant="ghost" aria-disabled={busy} onClick={() => !busy && close()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
