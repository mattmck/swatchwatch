import type { AdminSourceListItem } from "swatchwatch-shared";

/** Pure helpers of the comma-separated data source field (`SourceNamesInput`). */
export type SourceOption = Pick<AdminSourceListItem, "name" | "displayName" | "kind" | "enabled">;

/** The finished names before the last comma, and the one being typed. */
function splitNames(text: string): { done: string[]; typing: string } {
  const parts = text.split(",").map((part) => part.trim());
  const typing = parts.pop() ?? "";
  return { done: parts.filter(Boolean), typing };
}

/** Sources matching the name being typed: those that start with it first, already picked ones left out. */
export function suggestSources(sources: readonly SourceOption[], text: string): SourceOption[] {
  const { done, typing } = splitNames(text);
  const needle = typing.toLowerCase();
  const rank = (source: SourceOption) => {
    const names = [source.displayName.toLowerCase(), source.name.toLowerCase()];
    if (names.some((name) => name.startsWith(needle))) return 0;
    return names.some((name) => name.includes(needle)) ? 1 : 2;
  };
  return sources
    .filter((source) => !done.includes(source.name) && rank(source) < 2)
    .sort((a, b) => rank(a) - rank(b) || a.displayName.localeCompare(b.displayName));
}

/** The field's text after picking `name`: it replaces the name being typed (`single`: the whole field). */
export function pickSourceName(text: string, name: string, single: boolean): string {
  return single ? name : `${[...splitNames(text).done, name].join(", ")}, `;
}

/** Typed names that are no data source; empty while the list is not loaded. */
export function unknownSourceNames(sources: readonly SourceOption[] | null, text: string): string[] {
  if (!sources) return [];
  const known = new Set(sources.map((source) => source.name));
  const { done, typing } = splitNames(text);
  return [...done, typing].filter((name) => name && !known.has(name));
}
