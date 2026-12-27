import { FeatureGate } from "@/components/feature-gate";

export const metadata = { title: "Gap Map" };

export default function GapMapLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <FeatureGate name="gapMap">{children}</FeatureGate>;
}
