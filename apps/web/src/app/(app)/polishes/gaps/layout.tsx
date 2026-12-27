import { FeatureGate } from "@/components/feature-gate";

export default function GapMapLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <FeatureGate name="gapMap">{children}</FeatureGate>;
}
