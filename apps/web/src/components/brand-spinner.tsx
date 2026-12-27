import { cn } from "@/lib/utils";

type BrandSpinnerProps = {
  label?: string;
  className?: string;
};

/** Three nail tips being painted, one after the other. */
export function BrandSpinner({ label = "Loading…", className }: BrandSpinnerProps) {
  return (
    <div
      className={cn("flex min-h-[360px] flex-col items-center justify-center gap-4 px-4", className)}
      role="status"
      aria-live="polite"
    >
      <span aria-hidden="true" className="flex gap-1.5">
        {["bg-brand-pink", "bg-brand-lilac", "bg-brand-purple"].map((color, index) => (
          <span key={color} className="polish-tip block aspect-[5/7] w-7 overflow-hidden border-0! bg-muted">
            <span className={cn("block size-full animate-coat", color)} style={{ animationDelay: `${index * 180}ms` }} />
          </span>
        ))}
      </span>
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
    </div>
  );
}
