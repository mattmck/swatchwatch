import type { AdminSourceListItem } from "swatchwatch-shared";
import { pickableSources, splitSources, type PickableSource } from "./source-groups";

/** Pure helpers of the comma-separated data source field (`SourceNamesInput`). */
export type SourceOption = PickableSource;

/** Every source of the admin list as a suggestion. */
export function sourceOptions(sources: readonly AdminSourceListItem[]): SourceOption[] {
  return pickableSources(sources, sources);
}

/** The finished names before the last comma, and the one being typed. */
function splitNames(text: string): { done: string[]; typing: string } {
  const parts = text.split(",").map((part) => part.trim());
  const typing = parts.pop() ?? "";
  return { done: parts.filter(Boolean), typing };
}

/**
 * Sources matching the name being typed, brand stores first: in each group those that start with it
 * lead, and already picked ones are left out.
 */
export function suggestSources(sources: readonly SourceOption[], text: string): SourceOption[] {
  const { done, typing } = splitNames(text);
  const needle = typing.toLowerCase();
  const rank = (source: SourceOption) => {
    const names = [source.label, source.name, source.details?.displayName ?? ""].map((name) => name.toLowerCase());
    if (names.some((name) => name.startsWith(needle))) return 0;
    return names.some((name) => name.includes(needle)) ? 1 : 2;
  };
  const { brandStores, others } = splitSources(
    sources.filter((source) => !done.includes(source.name) && rank(source) < 2)
  );
  const byRank = (group: SourceOption[]) => group.sort((a, b) => rank(a) - rank(b));
  return [...byRank(brandStores), ...byRank(others)];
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
