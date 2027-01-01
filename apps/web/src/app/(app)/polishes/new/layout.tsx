import { ManualAddGate } from "@/components/feature-gate";

export default function PolishFormLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <ManualAddGate>{children}</ManualAddGate>;
}
