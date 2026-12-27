import type { Metadata } from "next";
import { TITLE_TEMPLATE } from "@/lib/page-title";

/**
 * Names the browser tab. The template again: a plain title here would take the root layout's away from
 * the pages below. The pages wrap themselves in `RequireAuth` + `AppShell`.
 */
export const metadata: Metadata = {
  title: { default: "Admin", template: TITLE_TEMPLATE },
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
