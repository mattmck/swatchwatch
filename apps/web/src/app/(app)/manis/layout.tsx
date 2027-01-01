import { FeatureGate } from "@/components/feature-gate";

export const metadata = { title: "Mani Log" };

export default function ManisLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <FeatureGate name="maniLog">{children}</FeatureGate>;
}
