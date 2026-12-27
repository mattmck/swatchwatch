import { FeatureGate } from "@/components/feature-gate";

export default function PhotoMatchLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <FeatureGate name="photoMatch">{children}</FeatureGate>;
}
