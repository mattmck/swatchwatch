import { preload } from "react-dom";
import { CatalogChart } from "@/components/catalog-chart";
import { MarketingColorShowcase } from "@/components/marketing-color-showcase";
import { MarketingSignInLink } from "@/components/marketing-sign-in-link";
import { CATALOG_STATS_URL } from "@/lib/catalog-stats";

/** The chart, the words and the header share their left and right edges. */
const WIDE = "mx-auto w-full max-w-[100rem] px-5 sm:px-6";

const features = [
  {
    title: "Rapid Add by photo",
    description:
      "Photograph a bottle's label. SwatchWatch reads the brand and shade name, looks it up in the catalog, and tells you if you already own it.",
  },
  {
    title: "Search by color",
    description:
      "Pick a color and see which of your polishes come closest, which shades are near-duplicates, and which colors go with it.",
  },
  {
    title: "Your whole collection in one list",
    description:
      "Brands, finishes, ratings, notes and a wishlist, easy to filter. If you already keep a spreadsheet, import it.",
  },
];

/** Not in the beta. Say only what the repository shows, with no dates; take a line out when it ships. */
const inTheWorks = [
  { title: "iPhone app", stage: "In development", description: "SwatchWatch as an app on your phone." },
  { title: "Gap Map", stage: "In development", description: "See which colors your collection is missing." },
  { title: "Hands-free adding", stage: "Planned", description: "Say the bottle's name instead of tapping." },
];

export default function LandingPage() {
  // Asked for with the page, so the chart is painted soon after the headline shows.
  preload(CATALOG_STATS_URL, { as: "fetch", crossOrigin: "anonymous" });

  return (
    <div className="flex flex-col">
      <section className={`${WIDE} pt-8 pb-10 sm:pt-12 sm:pb-14`}>
        <h1 className="text-balance text-[2.625rem] font-extrabold leading-[1.02] tracking-[-0.02em] font-stretch-expanded sm:text-6xl lg:text-[min(6.6vw,6.6rem)]">
          Know every polish you own
        </h1>
        <div className="mt-5 grid gap-6 sm:mt-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <p className="max-w-xl text-lg text-muted-foreground sm:text-xl">
            Check a bottle before you buy it again, and find the colors that go together.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
            <MarketingSignInLink className="h-12 w-full px-8 text-base sm:w-auto" />
            <p className="max-w-72 text-sm text-muted-foreground">
              Invited beta: sign in with the email address your invitation was sent to.
            </p>
          </div>
        </div>
        <CatalogChart className="mt-8 sm:mt-10" />
      </section>

      <section aria-labelledby="in-the-works" className="border-t">
        <div className={`${WIDE} grid gap-5 py-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,3fr)] lg:gap-10`}>
          <h2 id="in-the-works" className="heading-card">
            In the works
            <span className="block text-sm font-normal text-muted-foreground font-stretch-normal">Not in the beta yet</span>
          </h2>
          <ul className="grid gap-4 sm:grid-cols-3 sm:gap-8">
            {inTheWorks.map((item) => (
              <li key={item.title}>
                <p className="font-semibold">{item.title}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">{item.description}</p>
                <p className="mt-1 text-sm">{item.stage}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="what-it-does" className="border-t">
        <div className={`${WIDE} py-14 sm:py-20`}>
          <h2 id="what-it-does" className="heading-page">
            What it does
          </h2>
          <div className="mt-8 grid gap-8 sm:grid-cols-3 sm:gap-10">
            {features.map((feature) => (
              <div key={feature.title}>
                <h3 className="heading-card">{feature.title}</h3>
                <p className="mt-2 max-w-prose text-muted-foreground">{feature.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <MarketingColorShowcase />

      <section aria-labelledby="invitation" className="border-t">
        <div className={`${WIDE} flex flex-col gap-6 py-14 sm:py-20 lg:flex-row lg:items-center lg:justify-between`}>
          <div>
            <h2 id="invitation" className="heading-page">
              Have an invitation?
            </h2>
            <p className="mt-3 max-w-prose text-muted-foreground">
              Sign in with the email address it was sent to and start adding your collection. For now,
              SwatchWatch is open only to people with an invitation.
            </p>
          </div>
          <MarketingSignInLink className="h-12 w-full px-8 text-base sm:w-auto sm:self-start lg:self-auto" />
        </div>
      </section>
    </div>
  );
}
