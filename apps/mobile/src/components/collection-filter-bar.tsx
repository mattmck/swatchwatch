import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import {
  COLOR_FAMILIES,
  COLOR_FAMILY_LABELS,
  COLOR_FAMILY_SWATCH_HEX,
  NO_PLACE,
  PRODUCT_CATEGORIES,
  PRODUCT_CATEGORY_LABELS,
  type StoragePlaceRef,
} from "swatchwatch-shared";
import {
  activeFilterCount,
  clearBarFilters,
  COLLECTION_SORTS,
  presetHasPlaces,
  toggleInList,
  type CollectionView,
} from "@/lib/collection-filters";
import { useTheme } from "@/theme/theme";
import { ColorDot } from "./swatch";
import { AppText, Chip, MIN_TOUCH_TARGET } from "./ui";

/**
 * Collapsible filter bar for the Collection tab (web: the `/polishes` family / Category chips,
 * Untried toggle and sort menu). Collapsed it shows one "Filters" row with the active count and
 * Clear; the bar opens by itself when a deep link arrives with filters set.
 */
export function CollectionFilterBar({
  view,
  onChange,
  showUntried,
  places,
}: {
  view: CollectionView;
  onChange: (next: CollectionView) => void;
  /** "Untried only", while the mani log is on. */
  showUntried: boolean;
  /** The user's storage places (#1117); empty while the feature is off, or when there is nothing to choose. */
  places: readonly StoragePlaceRef[];
}) {
  const theme = useTheme();
  const count = activeFilterCount(view);
  const [open, setOpen] = useState(count > 0);
  const [seenCount, setSeenCount] = useState(count);
  // A deep link that sets filters while the bar is closed opens it (render-time state update).
  if (count !== seenCount) {
    setSeenCount(count);
    if (count > 0 && seenCount === 0) setOpen(true);
  }
  // Accessories are listed only when selected (a deep link); the web shows all six.
  const categories = PRODUCT_CATEGORIES.filter((c) => c !== "accessory" || view.categories.includes(c));

  return (
    <View style={{ gap: theme.spacing(2) }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing(3), paddingHorizontal: theme.spacing(4) }}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={count > 0 ? `Filters, ${count} active` : "Filters"}
          onPress={() => setOpen((o) => !o)}
          testID="filters-toggle"
          style={{ minHeight: MIN_TOUCH_TARGET, minWidth: MIN_TOUCH_TARGET, justifyContent: "center" }}
        >
          <AppText variant="small" style={{ fontWeight: "600", color: theme.colors.primary }}>
            {open ? "Hide filters" : "Filters"}
            {count > 0 ? ` (${count})` : ""}
          </AppText>
        </Pressable>
        {count > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear filters"
            onPress={() => onChange(clearBarFilters(view))}
            style={{ minHeight: MIN_TOUCH_TARGET, minWidth: MIN_TOUCH_TARGET, justifyContent: "center" }}
          >
            <AppText variant="small" muted>
              Clear
            </AppText>
          </Pressable>
        )}
      </View>
      {open && (
        <View style={{ gap: theme.spacing(3) }} testID="filters-panel">
          <AppText variant="label" muted style={{ paddingHorizontal: theme.spacing(4) }}>
            Color
          </AppText>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: theme.spacing(2), paddingHorizontal: theme.spacing(4) }}
          >
            {COLOR_FAMILIES.map((family) => (
              <Chip
                key={family}
                label={COLOR_FAMILY_LABELS[family]}
                icon={<ColorDot hex={COLOR_FAMILY_SWATCH_HEX[family]} size={12} />}
                selected={view.families.includes(family)}
                onPress={() => onChange({ ...view, families: toggleInList(view.families, family, COLOR_FAMILIES) })}
              />
            ))}
          </ScrollView>

          <AppText variant="label" muted style={{ paddingHorizontal: theme.spacing(4) }}>
            Category
          </AppText>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: theme.spacing(2), paddingHorizontal: theme.spacing(4) }}
          >
            <Chip label="Any" selected={view.categories.length === 0} onPress={() => onChange({ ...view, categories: [] })} />
            {categories.map((category) => (
              <Chip
                key={category}
                label={PRODUCT_CATEGORY_LABELS[category]}
                selected={view.categories.includes(category)}
                onPress={() =>
                  onChange({ ...view, categories: toggleInList(view.categories, category, PRODUCT_CATEGORIES) })
                }
              />
            ))}
          </ScrollView>

          {places.length > 0 && presetHasPlaces(view.preset) && (
            <>
              <AppText variant="label" muted style={{ paddingHorizontal: theme.spacing(4) }}>
                Place
              </AppText>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: theme.spacing(2), paddingHorizontal: theme.spacing(4) }}
              >
                {[{ id: "", name: "Any" }, ...places, { id: NO_PLACE, name: "No place" }].map(({ id, name }) => (
                  <Chip
                    key={id}
                    label={name}
                    accessibilityLabel={id && id !== NO_PLACE ? `Lives in ${name}` : `${name}${id ? "" : " place"}`}
                    selected={view.place === id}
                    onPress={() => onChange({ ...view, place: id })}
                  />
                ))}
              </ScrollView>
            </>
          )}

          {showUntried && view.preset === "owned" && (
            <View style={{ flexDirection: "row", paddingHorizontal: theme.spacing(4) }}>
              <Chip label="Untried only" selected={view.untried} onPress={() => onChange({ ...view, untried: !view.untried })} />
            </View>
          )}

          <AppText variant="label" muted style={{ paddingHorizontal: theme.spacing(4) }}>
            Sort by
          </AppText>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: theme.spacing(2), paddingHorizontal: theme.spacing(4) }}
          >
            {COLLECTION_SORTS.map((sort) => (
              <Chip
                key={sort.key}
                label={sort.label}
                selected={view.sort === sort.key}
                onPress={() => onChange({ ...view, sort: sort.key })}
              />
            ))}
          </ScrollView>
        </View>
      )}
    </View>
  );
}
