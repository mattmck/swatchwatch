"use client";

import dynamic from "next/dynamic";
import { Suspense } from "react";
import { BrandSpinner } from "@/components/brand-spinner";

const ClientContent = dynamic(() => import("./detail-shell"), {
  ssr: false,
  loading: () => <BrandSpinner label="Loading polish details…" className="min-h-[240px]" />,
});

export default function PolishDetailPage() {
  return (
    <Suspense fallback={<BrandSpinner label="Loading polish details…" className="min-h-[240px]" />}>
      <ClientContent />
    </Suspense>
  );
}
