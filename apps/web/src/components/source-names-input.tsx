"use client";

import { Fragment, useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { BRAND_STORES_TITLE, OTHER_SOURCES_TITLE } from "@/lib/source-groups";
import { pickSourceName, suggestSources, unknownSourceNames, type SourceOption } from "@/lib/source-suggestions";
import { cn } from "@/lib/utils";

/**
 * Comma-separated data source names with suggestions: type part of a store's name, then click it or
 * use the arrow keys and Enter. Without a loaded list (`sources` null) it is a plain text field.
 */
export function SourceNamesInput({
  label,
  value,
  onChange,
  sources,
  single = false,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  sources: SourceOption[] | null;
  /** The field takes one name; picking replaces what is there. */
  single?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const options = open && sources ? suggestSources(sources, value) : [];
  const expanded = options.length > 0;
  // While the list is open the name is still being typed, so it is not called unknown yet.
  const unknown = open ? [] : unknownSourceNames(sources, value);

  const highlight = (index: number) => {
    setActive(index);
    document.getElementById(`${id}-${index}`)?.scrollIntoView({ block: "nearest" });
  };

  const pick = (name: string) => {
    onChange(pickSourceName(value, name, single));
    setActive(-1);
    // Closed, so it does not cover the job's buttons; typing, a click or an arrow key opens it again.
    setOpen(false);
    inputRef.current?.focus();
  };

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!expanded) {
        setOpen(true);
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      highlight(active < 0 ? (step > 0 ? 0 : options.length - 1) : (active + step + options.length) % options.length);
    } else if (event.key === "Enter" && expanded && active >= 0) {
      event.preventDefault();
      pick(options[active].name);
    } else if (event.key === "Escape" && expanded) {
      event.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  }

  return (
    <div className="relative min-w-[12rem] flex-1 space-y-1 text-xs">
      <label htmlFor={id} className="text-muted-foreground">
        {label}
      </label>
      <Input
        ref={inputRef}
        id={id}
        role="combobox"
        aria-expanded={expanded}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? `${id}-${active}` : undefined}
        aria-describedby={unknown.length > 0 ? `${id}-unknown` : undefined}
        aria-invalid={unknown.length > 0}
        className="h-8"
        placeholder="Type a store name, e.g. Orly"
        autoComplete="off"
        spellCheck={false}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value);
          setActive(-1);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
      />
      {expanded ? (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label="Data sources"
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-60 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
          // Keep the focus in the field, so a click or a drag of the scrollbar does not close the list.
          onMouseDown={(event) => event.preventDefault()}
        >
          {options.map((source, index) => (
            <Fragment key={source.name}>
              {index === 0 || (source.group === "brand") !== (options[index - 1].group === "brand") ? (
                <li role="presentation" className="px-2 pb-1 pt-2 font-semibold text-muted-foreground">
                  {source.group === "brand" ? BRAND_STORES_TITLE : OTHER_SOURCES_TITLE}
                </li>
              ) : null}
              <li
                id={`${id}-${index}`}
                role="option"
                aria-selected={index === active}
                className={cn("cursor-pointer rounded-sm px-2 py-1.5 hover:bg-accent", index === active && "bg-accent")}
                onClick={() => pick(source.name)}
              >
                <span className="block text-sm">
                  {source.label}
                  <span className="text-xs text-muted-foreground"> · {source.type}</span>
                </span>
                <span className="block break-all text-muted-foreground">
                  {source.name}
                  {source.details && !source.details.enabled ? " · off" : ""}
                </span>
              </li>
            </Fragment>
          ))}
        </ul>
      ) : null}
      {unknown.length > 0 ? (
        <p id={`${id}-unknown`} className="text-destructive">
          Not a source this job can use: {unknown.join(", ")}
        </p>
      ) : null}
    </div>
  );
}
