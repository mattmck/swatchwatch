"use client";

import { useSearchParams } from "next/navigation";
import PolishDetailClient from "./polish-detail-client";

export default function DetailShell() {
  const searchParams = useSearchParams();
  // Without an id it says so, with the way back.
  return <PolishDetailClient id={searchParams.get("id") ?? ""} returnTo={searchParams.get("returnTo")} />;
}
