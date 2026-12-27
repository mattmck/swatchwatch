import type { ReactNode } from "react";
import { CircleAlert } from "lucide-react";

/** Something to look at before going on, under a field or a photo. Not an error: nothing has failed. */
export function FieldNote({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-sm">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
