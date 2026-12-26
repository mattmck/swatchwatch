import { FeatureGate } from "@/components/feature-gate";

export default function LooksLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <FeatureGate name="looks">{children}</FeatureGate>;
}
