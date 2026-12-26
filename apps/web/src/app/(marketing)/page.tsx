import Link from "next/link";
import { Button } from "@/components/ui/button";
import { SwatchWatchIcon } from "@/components/brand/swatchwatch-brand";
import { ScrollFadeIn } from "@/components/scroll-fade-in";
import { MarketingColorShowcase } from "@/components/marketing-color-showcase";
import { Palette, Camera, LayoutGrid } from "lucide-react";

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
              <Button
                asChild
                variant="brand"
                size="lg"
                className="w-full px-8 sm:w-auto"
              >
                <Link href="/dashboard">Open App</Link>
              </Button>
            </div>
            <p className="mx-auto mt-4 max-w-md text-sm text-brand-purple-deep/75 dark:text-brand-lilac/80">
              SwatchWatch is in invited beta. Sign-up is by invitation for now.
            </p>
          </div>
        </div>
      </section>

      {/* ── Features ── */}
      <section className="py-12 sm:py-24">
        <div className="mx-auto max-w-6xl px-5 sm:px-6">
          <ScrollFadeIn>
            <div className="text-center">
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl md:text-4xl">
                What it does
              </h2>
            </div>
          </ScrollFadeIn>

          <div className="mt-10 grid gap-4 sm:mt-16 sm:gap-8 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((feature, i) => (
              <ScrollFadeIn key={feature.title} delay={i * 120}>
                <div className="marketing-surface h-full p-6 sm:p-8">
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
              </ScrollFadeIn>
            ))}
          </div>
        </div>
      </section>

      {/* ── Color Showcase ── */}
      <section className="bg-muted/35 py-12 sm:py-24">
        <div className="mx-auto max-w-6xl px-5 sm:px-6">
          <ScrollFadeIn>
            <div className="text-center">
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl md:text-4xl">
                See which colors go together
              </h2>
              <p className="mx-auto mt-3 max-w-2xl text-sm text-muted-foreground sm:mt-4 sm:text-base">
                Choose a palette, then tap its dots to see each color.
              </p>
            </div>
          </ScrollFadeIn>

          <ScrollFadeIn delay={120}>
            <MarketingColorShowcase />
          </ScrollFadeIn>
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="bg-gradient-hero py-12 sm:py-24">
        <ScrollFadeIn>
          <div className="mx-auto max-w-3xl px-5 text-center sm:px-6">
            <h2 className="text-2xl font-bold tracking-tight text-brand-ink dark:text-white sm:text-3xl md:text-4xl">
              Have an invitation?
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-sm text-brand-purple-deep/70 dark:text-brand-lilac/85 sm:mt-4 sm:text-base">
              SwatchWatch is in invited beta, so sign-up is by invitation for
              now. If you have one, sign in and start adding your collection.
            </p>
            <div className="mt-8">
              <Button
                asChild
                variant="brand"
                size="lg"
                className="w-full px-10 sm:w-auto"
              >
                <Link href="/dashboard">Open App</Link>
              </Button>
            </div>
          </div>
        </ScrollFadeIn>
      </section>
    </div>
  );
}
