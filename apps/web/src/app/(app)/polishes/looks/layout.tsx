import { FeatureGate } from "@/components/feature-gate";

export const metadata = { title: "Looks" };

export default function LooksLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <FeatureGate name="looks">{children}</FeatureGate>;
}
