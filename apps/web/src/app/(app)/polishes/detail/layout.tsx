import type { Metadata } from "next";

export const metadata: Metadata = { title: "Polish" };

export default function PolishDetailLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
