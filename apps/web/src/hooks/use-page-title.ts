"use client";

import { useLayoutEffect } from "react";
import { pageTitle } from "@/lib/page-title";

/**
 * The browser title for something only the browser knows, such as a polish's name; null keeps the
 * route's own (`metadata` in its `layout.tsx`). Next writes the route's title whenever its metadata
 * arrives, which may be after this, so the title is watched while the page is open.
 */
export function usePageTitle(name: string | null): void {
  useLayoutEffect(() => {
    if (!name) return;
    // As `document.title` reads it back: with other spaces it would never be equal, and be set forever.
    const wanted = pageTitle(name).replace(/\s+/g, " ").trim();
    let routeTitle = document.title;
    const apply = () => {
      if (document.title === wanted) return;
      routeTitle = document.title;
      document.title = wanted;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      // Unless the next page has set its own already.
      if (document.title === wanted) document.title = routeTitle;
    };
  }, [name]);
}
