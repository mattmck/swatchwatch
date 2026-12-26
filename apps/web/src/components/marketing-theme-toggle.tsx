"use client";

import { useSyncExternalStore } from "react";
import type { LucideIcon } from "lucide-react";
import { Laptop, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  getServerThemeState,
  getThemeState,
  setThemePreference,
  subscribeTheme,
  type ThemePreference,
} from "@/lib/theme-preference";

const THEME_OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string; icon: LucideIcon }> = [
  { value: "system", label: "System", icon: Laptop },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];

function useTheme() {
  return useSyncExternalStore(subscribeTheme, getThemeState, getServerThemeState);
}

/** The three theme choices, for any dropdown menu (the theme button's and the account menu's). */
export function ThemeMenuItems() {
  const { preference } = useTheme();
  return (
    <DropdownMenuRadioGroup
      value={preference}
      onValueChange={(value) => setThemePreference(value as ThemePreference)}
      aria-label="Theme"
    >
      {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
        <DropdownMenuRadioItem key={value} value={value}>
          <Icon className="size-4" aria-hidden="true" />
          {label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

export function ThemeToggle({ className }: { className?: string } = {}) {
  const { preference, resolved } = useTheme();
  const TriggerIcon = resolved === "dark" ? Moon : Sun;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="icon-sm"
          className={cn(className)}
          aria-label={`Theme: ${preference}`}
          title={`Theme: ${preference}`}
        >
          <TriggerIcon className="size-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <ThemeMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Kept for backwards compatibility in marketing layout imports.
export function MarketingThemeToggle() {
  return <ThemeToggle />;
}
