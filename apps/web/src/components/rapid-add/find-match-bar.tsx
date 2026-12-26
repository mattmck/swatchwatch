"use client";

import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface FindMatchBarProps {
  matching: boolean;
  disabled: boolean;
  /** One line under the button: what it waits for, or what it will do. */
  hint: string;
  onFindMatch: () => void;
  /** Missing when there is nothing to start over from. */
  onStartOver?: () => void;
  startOverDisabled: boolean;
}

/** "Find match" and "Start over", under the camera until there is a result. */
export function FindMatchBar({ matching, disabled, hint, onFindMatch, onStartOver, startOverDisabled }: FindMatchBarProps) {
  return (
    <div className="space-y-2">
      <Button type="button" variant="brand" size="lg" className="w-full" onClick={onFindMatch} disabled={disabled}>
        {matching ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}
        {matching ? "Matching…" : "Find match"}
      </Button>
      <p className="text-center text-xs text-muted-foreground">{hint}</p>
      {onStartOver && (
        <Button type="button" variant="ghost" className="w-full" onClick={onStartOver} disabled={startOverDisabled}>
          Start over
        </Button>
      )}
    </div>
  );
}
