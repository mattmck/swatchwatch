import type { Metadata } from "next";

export const metadata: Metadata = { title: "Color Search" };

export default function ColorSearchLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
