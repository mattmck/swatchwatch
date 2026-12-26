import type { Metadata } from "next";

/** Names the browser tab. The pages wrap themselves in `RequireAuth` + `AppShell`. */
export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };

export default function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
