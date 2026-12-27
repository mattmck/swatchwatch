import type { Metadata } from "next";
import { TITLE_TEMPLATE } from "@/lib/page-title";

/** The template again: a plain title here would take the root layout's away from the pages below. */
export const metadata: Metadata = { title: { default: "Polishes", template: TITLE_TEMPLATE } };

export default function PolishesLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
