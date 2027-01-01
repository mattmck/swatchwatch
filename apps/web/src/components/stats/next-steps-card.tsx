import Link from "next/link";
import type { Polish } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { PRIMARY_ADD_POLISH_OPTION } from "@/lib/add-polish-options";
import { COLLECTION_HREF } from "@/lib/app-nav";
import { logManiHref, polishToLog, type StatsStep } from "@/lib/collection-stats";
import { StatsPanel } from "./stats-panel";

interface NextStepsCardProps {
  steps: readonly StatsStep[];
  /** The newest owned polishes. */
  owned: readonly Polish[];
  /** `currencyKey` of the selected currency. */
  currency: string;
  maniLog: boolean;
  /** Some polish has a price, so a first mani also gives a cost per wear. */
  hasPrices: boolean;
}

/** One card in place of the panels that have nothing to show yet: what to add, and what it brings (#1017). */
export function NextStepsCard({ steps, owned, currency, maniLog, hasPrices }: NextStepsCardProps) {
  // One with a price first: logging it gives a cost per wear too.
  const toLog = (hasPrices ? polishToLog(owned, currency) : undefined) ?? polishToLog(owned);
  const items = steps.map((step) => {
    if (step === "price") {
      return {
        title: "Add what you paid",
        text: `Open a polish, choose Edit and type its price to see what you spend by brand and month${
          maniLog ? ", and what each wear costs" : ""
        }.`,
        action: { label: "Open your collection", href: COLLECTION_HREF },
      };
    }
    if (step === "mani") {
      return {
        title: "Log a mani",
        text: `Write down what you wear to see what you reach for most${hasPrices ? " and what each wear costs" : ""}.`,
        // None among the newest polishes the dashboard has here: the log itself finds one.
        action: toLog
          ? { label: `Log a mani with ${toLog.name}`, href: logManiHref(toLog) }
          : { label: "Open the mani log", href: "/manis" },
      };
    }
    return {
      title: "Add a color polish you own",
      text: "Wear counts are for color polishes and toppers.",
      action: { label: PRIMARY_ADD_POLISH_OPTION.title, href: PRIMARY_ADD_POLISH_OPTION.href },
    };
  });

  return (
    <StatsPanel title="See more here" description="What to add, and what it shows you">
      <ul role="list" className="divide-y divide-border/70">
        {items.map(({ title, text, action }) => (
          <li key={title} className="space-y-2 py-4 first:pt-0 last:pb-0">
            <p className="font-medium">{title}</p>
            <p className="text-sm text-muted-foreground">{text}</p>
            {/* A polish name can be long: the button wraps instead of leaving the card. */}
            <Button asChild size="sm" variant="outline" className="h-auto min-h-8 max-w-full shrink whitespace-normal py-1">
              <Link href={action.href}>{action.label}</Link>
            </Button>
          </li>
        ))}
      </ul>
    </StatsPanel>
  );
}
