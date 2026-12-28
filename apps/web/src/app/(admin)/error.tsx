"use client";

import { RouteError } from "@/components/route-error";

// The (admin) layout adds nothing around its pages (they wrap themselves in AppShell), so this
// renders full-screen, with a margin of its own.
export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <RouteError error={error} reset={reset} boundary="admin" className="min-h-screen px-4" />;
}
