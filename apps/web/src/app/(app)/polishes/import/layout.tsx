import type { Metadata } from "next";

export const metadata: Metadata = { title: "Import a Spreadsheet" };

export default function ImportLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
