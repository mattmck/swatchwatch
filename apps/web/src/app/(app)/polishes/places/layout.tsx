import { FeatureGate } from "@/components/feature-gate";

export const metadata = { title: "Places" };

export default function PlacesLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <FeatureGate name="storagePlaces">{children}</FeatureGate>;
}
