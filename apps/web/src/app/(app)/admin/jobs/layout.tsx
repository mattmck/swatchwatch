import type { Metadata } from "next";

export const metadata: Metadata = { title: "Admin Jobs" };

export default function AdminJobsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
