import { BRAND_STORES_TITLE, OTHER_SOURCES_TITLE, splitSources, type PickableSource } from "@/lib/source-groups";
import { SelectGroup, SelectItem, SelectLabel } from "@/components/ui/select";

/** `<SelectContent>` items for picking a data source: brand stores first, then the rest. */
export function SourceSelectGroups({ sources }: { sources: PickableSource[] }) {
  const { brandStores, others } = splitSources(sources);
  return [
    { title: BRAND_STORES_TITLE, items: brandStores },
    { title: OTHER_SOURCES_TITLE, items: others },
  ].map(({ title, items }) =>
    items.length > 0 ? (
      <SelectGroup key={title}>
        <SelectLabel>{title}</SelectLabel>
        {items.map((source) => (
          <SelectItem key={source.name} value={source.name}>
            {source.label}
            {source.type ? <span className="text-muted-foreground"> · {source.type}</span> : null}
          </SelectItem>
        ))}
      </SelectGroup>
    ) : null
  );
}
