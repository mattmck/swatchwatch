import { FeatureGate } from "@/components/feature-gate";

export const metadata = { title: "Photo Match" };

export default function PhotoMatchLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <FeatureGate name="photoMatch">{children}</FeatureGate>;
}
