import { SwatchWatchIcon } from "@/components/brand/swatchwatch-brand";
import { MarketingSignInLink } from "@/components/marketing-sign-in-link";
import { MarketingColorShowcase } from "@/components/marketing-color-showcase";
import { MarketingCatalogCounts } from "@/components/marketing-catalog-counts";
import { Palette, Camera, LayoutGrid, Grid3x3, Mic, Smartphone } from "lucide-react";

const features = [
  {
    icon: Camera,
    title: "Rapid Add by photo",
    description:
      "Photograph a bottle's label. SwatchWatch reads the brand and shade name, looks it up in the catalog, and tells you if you already own it.",
  },
  {
    icon: Palette,
    title: "Search by color",
    description:
      "Pick a color and see which of your polishes come closest, which shades are near-duplicates, and which colors go with it.",
  },
  {
    icon: LayoutGrid,
    title: "Your whole collection in one list",
    description:
      "Brands, finishes, ratings, notes and a wishlist, easy to filter. If you already keep a spreadsheet, import it.",
  },
];

/** Not in the beta. Say only what the repository shows, with no dates; take a line out when it ships. */
const inTheWorks = [
  { icon: Smartphone, title: "iPhone app", stage: "In development", description: "SwatchWatch as an app on your phone." },
  { icon: Grid3x3, title: "Gap Map", stage: "In development", description: "See which colors your collection is missing." },
  { icon: Mic, title: "Hands-free adding", stage: "Planned", description: "Say the bottle's name instead of tapping." },
];

export default function LandingPage() {
  return (
    <div className="flex flex-col">
      {/* ── Hero ── */}
      <section className="relative overflow-hidden bg-gradient-hero py-12 sm:py-20">
        {/* Decorative blurred circles */}
        <div
          className="pointer-events-none absolute -left-24 top-14 size-56 animate-float rounded-full opacity-30 blur-3xl sm:-left-20 sm:top-1/4 sm:size-72"
          style={{ background: "#ff4fb8" }}
        />
        <div
          className="pointer-events-none absolute -right-24 bottom-6 size-60 animate-float-slow rounded-full opacity-20 blur-3xl sm:-right-20 sm:bottom-1/4 sm:size-80"
          style={{ background: "#7b2eff" }}
        />
        <div
          className="pointer-events-none absolute left-1/2 top-6 size-28 -translate-x-1/2 animate-float-delayed rounded-full opacity-25 blur-3xl sm:top-10 sm:size-40"
          style={{ background: "#c5a6ff" }}
        />

        <div className="relative mx-auto max-w-4xl px-5 text-center sm:px-6">
          <div className="mb-6 flex justify-center sm:mb-8">
            <span className="inline-flex h-16 w-16 items-center justify-center rounded-full border border-brand-purple/20 bg-white/75 shadow-glow-brand backdrop-blur-sm dark:border-brand-lilac/35 dark:bg-background/70 sm:h-[4.5rem] sm:w-[4.5rem]">
              <SwatchWatchIcon name="monogram" size={52} title="SwatchWatch" />
            </span>
          </div>

          <div>
            <p className="mb-4 flex justify-center sm:mb-5">
              <span className="inline-flex items-center rounded-full border border-brand-purple/25 bg-white/70 px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-brand-purple-deep backdrop-blur-sm dark:border-brand-lilac/35 dark:bg-background/60 dark:text-brand-lilac">
                Invited beta
              </span>
            </p>
          </div>

          <div>
            <h1 className="text-4xl leading-[1.03] tracking-tight sm:text-5xl lg:text-6xl">
              <span className="font-semibold text-gradient-brand">Your polish collection,</span>
              <br />
              <span className="font-black text-brand-ink dark:text-brand-lilac">beautifully organized.</span>
            </h1>
          </div>

          <div>
            <p className="mx-auto mt-5 max-w-2xl text-base text-brand-purple-deep/80 dark:text-brand-lilac/90 sm:mt-6 sm:text-lg lg:text-2xl lg:leading-relaxed">
              Know what you own, check a bottle before you buy it again, and find the
              colors that go together.
            </p>
          </div>

          <div>
            <div className="mt-8 flex flex-col items-center gap-3 sm:mt-10 sm:flex-row sm:justify-center sm:gap-4">
              <MarketingSignInLink className="w-full px-8 sm:w-auto" />
            </div>
            <p className="mx-auto mt-4 max-w-md text-sm text-brand-purple-deep/75 dark:text-brand-lilac/80">
              SwatchWatch is an invited beta. Sign in with the email address your invitation was
              sent to.
            </p>
          </div>
        </div>
      </section>

      {/* ── In the works ── */}
      <section aria-labelledby="in-the-works" className="border-b border-border/70 bg-muted/35 py-6 sm:py-8">
        <div className="mx-auto max-w-6xl px-5 sm:px-6">
          <h2 id="in-the-works" className="text-sm font-semibold text-foreground">
            In the works <span className="font-normal text-muted-foreground">(not in the beta yet)</span>
          </h2>
          <ul className="mt-3 grid gap-4 sm:grid-cols-3 sm:gap-6">
            {inTheWorks.map((item) => (
              <li key={item.title} className="flex items-start gap-3">
                <item.icon className="mt-0.5 size-5 shrink-0 text-brand-purple dark:text-brand-lilac" aria-hidden="true" />
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-foreground">
                    {item.title} <span className="font-normal text-muted-foreground">· {item.stage}</span>
                  </p>
                  <p className="text-muted-foreground">{item.description}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── Features ── */}
      <section className="py-12 sm:py-24">
        <div className="mx-auto max-w-6xl px-5 sm:px-6">
          <div className="text-center">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl md:text-4xl">
              What it does
            </h2>
            <MarketingCatalogCounts />
          </div>

          <div className="mt-10 grid gap-4 sm:mt-16 sm:gap-8 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((feature) => (
              <div key={feature.title} className="marketing-surface h-full p-6 sm:p-8">
                <div className="mb-4 inline-flex size-12 items-center justify-center rounded-xl bg-gradient-brand text-white">
                  <feature.icon className="size-6" aria-hidden="true" />
                </div>
                <h3 className="mb-2 text-lg font-semibold text-foreground">
                  {feature.title}
                </h3>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {feature.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Color Showcase ── */}
      <section className="bg-muted/35 py-12 sm:py-24">
        <div className="mx-auto max-w-6xl px-5 sm:px-6">
          <div className="text-center">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl md:text-4xl">
              See which colors go together
            </h2>
            <p className="mx-auto mt-3 max-w-2xl text-sm text-muted-foreground sm:mt-4 sm:text-base">
              Choose a palette, then tap its dots to see each color.
            </p>
          </div>

          <MarketingColorShowcase />
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="bg-gradient-hero py-12 sm:py-24">
        <div className="mx-auto max-w-3xl px-5 text-center sm:px-6">
          <h2 className="text-2xl font-bold tracking-tight text-brand-ink dark:text-white sm:text-3xl md:text-4xl">
            Have an invitation?
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm text-brand-purple-deep/70 dark:text-brand-lilac/85 sm:mt-4 sm:text-base">
            Sign in with the email address it was sent to and start adding your collection.
            For now, SwatchWatch is open only to people with an invitation.
          </p>
          <div className="mt-8">
            <MarketingSignInLink className="w-full px-10 sm:w-auto" />
          </div>
        </div>
      </section>
    </div>
  );
}
