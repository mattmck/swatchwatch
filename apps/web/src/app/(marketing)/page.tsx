import Link from "next/link";
import { Button } from "@/components/ui/button";
import { SwatchWatchIcon } from "@/components/brand/swatchwatch-brand";
import { ScrollFadeIn } from "@/components/scroll-fade-in";
import { MarketingColorShowcase } from "@/components/marketing-color-showcase";
import { Palette, Camera, LayoutGrid } from "lucide-react";

const features = [
  {
    icon: Palette,
    title: "Color Intelligence",
    description:
      "Search your collection by color. Find similar shades, complementary matches, and harmonious palettes using perceptual OKLAB color science.",
  },
  {
    icon: Camera,
    title: "Rapid Add by photo",
    description:
      "Photograph a bottle's label. SwatchWatch reads the brand and shade name, looks it up in the catalog, and tells you if you already own it before you add it.",
  },
  {
    icon: LayoutGrid,
    title: "Organize Everything",
    description:
      "Track brands, finishes, collections, and ratings. Filter and sort your entire collection in seconds.",
  },
];

export default function LandingPage() {
  return (
    <div className="flex flex-col">
      {/* ── Hero ── */}
      <section className="relative overflow-hidden bg-gradient-hero py-16 sm:py-24 lg:py-36">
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
          <ScrollFadeIn className="mb-6 flex justify-center sm:mb-8">
            <span className="inline-flex h-16 w-16 items-center justify-center rounded-full border border-brand-purple/20 bg-white/75 shadow-glow-brand backdrop-blur-sm dark:border-brand-lilac/35 dark:bg-background/70 sm:h-[4.5rem] sm:w-[4.5rem]">
              <SwatchWatchIcon name="monogram" size={52} title="SwatchWatch" />
            </span>
          </ScrollFadeIn>

          <ScrollFadeIn delay={50}>
            <p className="mb-4 flex justify-center sm:mb-5">
              <span className="inline-flex items-center rounded-full border border-brand-purple/25 bg-white/70 px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-brand-purple-deep backdrop-blur-sm dark:border-brand-lilac/35 dark:bg-background/60 dark:text-brand-lilac">
                Invited beta
              </span>
            </p>
          </ScrollFadeIn>

          <ScrollFadeIn delay={100}>
            <h1 className="text-4xl leading-[1.03] tracking-tight sm:text-5xl lg:text-7xl xl:text-8xl">
              <span className="font-semibold text-gradient-brand">Your polish collection,</span>
              <br />
              <span className="font-black text-brand-ink dark:text-brand-lilac">beautifully organized.</span>
            </h1>
          </ScrollFadeIn>

          <ScrollFadeIn delay={200}>
            <p className="mx-auto mt-5 max-w-2xl text-base text-brand-purple-deep/80 dark:text-brand-lilac/90 sm:mt-6 sm:text-lg lg:text-2xl lg:leading-relaxed">
              The smart nail polish manager that catalogs your shades, finds dupes,
              and discovers harmonious color pairings — all powered by color science.
            </p>
          </ScrollFadeIn>

          <ScrollFadeIn delay={350}>
            <div className="mt-8 flex flex-col items-center gap-3 sm:mt-10 sm:flex-row sm:justify-center sm:gap-4">
              <Button
                asChild
                variant="brand"
                size="lg"
                className="w-full px-8 sm:w-auto"
              >
                <Link href="/dashboard">Get Started</Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="lg"
                className="w-full border-brand-purple/30 px-8 text-brand-purple-deep hover:bg-brand-pink-light/25 dark:text-brand-lilac sm:w-auto"
              >
                <Link href="/polishes">View Collection</Link>
              </Button>
            </div>
            <p className="mx-auto mt-4 max-w-md text-sm text-brand-purple-deep/75 dark:text-brand-lilac/80">
              SwatchWatch is in invited beta. Sign-up is by invitation for now.
            </p>
          </ScrollFadeIn>
        </div>
      </section>

      {/* ── Features ── */}
      <section className="py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-5 sm:px-6">
          <ScrollFadeIn>
            <div className="text-center">
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl md:text-4xl">
                <span className="text-gradient-brand">Smart tools</span>{" "}
                for polish lovers
              </h2>
              <p className="mx-auto mt-3 max-w-2xl text-sm text-muted-foreground sm:mt-4 sm:text-base">
                Everything you need to manage, discover, and enjoy your nail polish
                collection.
              </p>
            </div>
          </ScrollFadeIn>

          <div className="mt-10 grid gap-4 sm:mt-16 sm:gap-8 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((feature, i) => (
              <ScrollFadeIn key={feature.title} delay={i * 120}>
                <div className="marketing-surface group p-6 transition-all hover:border-brand-purple/30 hover:bg-brand-pink-light/10 sm:p-8 dark:hover:bg-brand-purple/15">
                  <div className="mb-4 inline-flex size-12 items-center justify-center rounded-xl bg-gradient-brand text-white">
                    <feature.icon className="size-6" />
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
      <section className="bg-muted/35 py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-5 sm:px-6">
          <ScrollFadeIn>
            <div className="text-center">
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl md:text-4xl">
                Plan polished color stories faster
              </h2>
              <p className="mx-auto mt-3 max-w-2xl text-sm text-muted-foreground sm:mt-4 sm:text-base">
                Explore curated palettes, inspect harmony geometry, and watch polished
                sets assemble in real time.
              </p>
            </div>
          </ScrollFadeIn>

          <ScrollFadeIn delay={120}>
            <MarketingColorShowcase />
          </ScrollFadeIn>
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="bg-gradient-hero py-16 sm:py-24">
        <ScrollFadeIn>
          <div className="mx-auto max-w-3xl px-5 text-center sm:px-6">
            <h2 className="text-2xl font-bold tracking-tight text-brand-ink sm:text-3xl md:text-4xl">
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
