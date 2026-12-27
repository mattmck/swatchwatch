import { router } from "expo-router";
import type { ReactNode } from "react";
import { featureGateView, type UserFeatureName } from "swatchwatch-shared";
import { refreshUserFeatures, useUserFeaturesState } from "@/lib/use-user-features";
import { EmptyState } from "./empty-state";
import { CenteredState } from "./ui";

/** Pops back to the Collection when it is underneath, else opens it. */
const backToCollection = () => router.dismissTo("/");

/**
 * A feature's screen while the feature is on, else a short notice with a way back (#991, web:
 * `FeatureGate`). Links to it are hidden (`lib/entry-points.ts`); this is for someone who follows a
 * link or has the screen open when it is switched off.
 */
export function FeatureGate({ name, children }: { name: UserFeatureName; children: ReactNode }) {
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
