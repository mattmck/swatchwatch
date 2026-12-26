import { FeatureGate } from "@/components/feature-gate";

export default function ManisLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <FeatureGate name="maniLog">{children}</FeatureGate>;
}
