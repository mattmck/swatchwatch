"use client";

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { UserFeatureName } from "swatchwatch-shared";
import { BrandSpinner } from "@/components/brand-spinner";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import { usePageTitle } from "@/hooks/use-page-title";
import { refreshUserFeatures, useUserFeaturesState } from "@/lib/use-user-features";
import { featureGateView, manualFormAlwaysOpen } from "@/lib/user-features-store";

/**
 * A feature's page while the feature is on, else a short notice with a way back (#969). Put it in
 * the route's `layout.tsx`, so the page itself does not know about flags.
 */
export function FeatureGate({ name, children }: { name: UserFeatureName; children: ReactNode }) {
  const view = featureGateView(useUserFeaturesState(), name);
  // A feature that is off is not named anywhere, so not in the title either.
  usePageTitle(view === "closed" ? "Not available" : null);
  switch (view) {
    case "open":
      return children;
    case "loading":
      return <BrandSpinner />;
    case "failed":
      return (
        <ErrorState
          title="This page could not be loaded"
          message="Check your connection and try again."
          onRetry={() => void refreshUserFeatures()}
          action={
            <Button variant="link" asChild>
              <Link href="/dashboard">Back to the dashboard</Link>
            </Button>
          }
        />
      );
    case "closed":
      return (
        <EmptyState
          title="This isn't available yet"
          description="We're still working on this page."
          actionLabel="Back to the dashboard"
          actionHref="/dashboard"
        />
      );
  }
}

/** `/polishes/new`: gated only as a way to add a new polish by hand (`manualFormAlwaysOpen`). */
export function ManualAddGate({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<BrandSpinner />}>
      <ManualAddGateContent>{children}</ManualAddGateContent>
    </Suspense>
  );
}

function ManualAddGateContent({ children }: { children: ReactNode }) {
  const searchParams = useSearchParams();
  const alwaysOpen = manualFormAlwaysOpen(searchParams);
  const page = (
    <>
      <PageTitle name={searchParams.has("id") ? "Edit Polish" : "Add Polish"} />
      {children}
    </>
  );
  return alwaysOpen ? page : <FeatureGate name="manualAdd">{page}</FeatureGate>;
}

/** Only one title at a time: this one is on the page while the gate is open, and the gate's while it is closed. */
function PageTitle({ name }: { name: string }) {
  usePageTitle(name);
  return null;
}
