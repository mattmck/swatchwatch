import { router } from "expo-router";
import type { ReactNode } from "react";
import { featureGateView, type UserFeatureName } from "swatchwatch-shared";
import { refreshUserFeatures, useUserFeaturesState } from "@/lib/use-user-features";
import { EmptyState } from "./empty-state";
import { CenteredState } from "./ui";

/**
 * A feature's screen while the feature is on, else a short notice with a way back (#991, web:
 * `FeatureGate`). Links to it are hidden (`lib/entry-points.ts`); this is for someone who follows a
 * link or has the screen open when it is switched off. `tab`: the screen is a tab of its own.
 */
export function FeatureGate({ name, tab = false, children }: { name: UserFeatureName; tab?: boolean; children: ReactNode }) {
  // A pushed screen is taken off the Collection; from another tab there is nothing to take off.
  const backToCollection = () => (tab ? router.navigate("/") : router.dismissTo("/"));
  switch (featureGateView(useUserFeaturesState(), name)) {
    case "open":
      return children;
    case "loading":
      return <CenteredState loading />;
    case "failed":
      return (
        <EmptyState
          testID="feature-failed"
          title="This screen could not be loaded"
          message="Check your connection and try again."
          actions={[
            { title: "Try again", onPress: () => void refreshUserFeatures() },
            { title: "Back to your collection", onPress: backToCollection },
          ]}
        />
      );
    case "closed":
      return (
        <EmptyState
          testID="feature-closed"
          title="This isn't available yet"
          message="We're still working on this screen."
          actions={[{ title: "Back to your collection", onPress: backToCollection }]}
        />
      );
  }
}
