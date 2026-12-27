import type { Metadata } from "next";
import { TITLE_TEMPLATE } from "@/lib/page-title";

/** The template again: a plain title here would take the root layout's away from the pages below. */
export const metadata: Metadata = { title: { default: "Admin", template: TITLE_TEMPLATE } };

export default function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
