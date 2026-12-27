"use client";

import type { BarcodeCoverageBrand, BarcodeCoverageResponse } from "swatchwatch-shared";
import { getBarcodeCoverage } from "@/lib/api";
import { coveragePercent } from "@/lib/admin-barcodes";
import { PagedSection, usePagedList } from "./paged-list";

const COLUMNS: { key: keyof BarcodeCoverageBrand; label: string }[] = [
  { key: "shadesWithoutCode", label: "Without a code" },
  { key: "shadesWithCode", label: "With a code" },
  { key: "sharedCodes", label: "Shared codes" },
  { key: "learnedCodes", label: "Learned codes" },
  { key: "learnedShades", label: "Polishes learned" },
];
const GRID = "lg:grid lg:grid-cols-[minmax(8rem,1.4fr)_repeat(5,minmax(4.5rem,1fr))] lg:items-center lg:gap-3";

const brandTotal = (data: BarcodeCoverageResponse) => data.totals.brands;
const number = (value: number) => value.toLocaleString("en-US");

/** Per brand, how many polishes a scan finds (#1023). Brands with the most polishes missing come first. */
export function CoverageSection({ version }: { version: number }) {
  const list = usePagedList(getBarcodeCoverage, brandTotal, version);
  return (
    <section aria-labelledby="barcode-coverage-heading" className="space-y-3">
      <div>
        <h3 id="barcode-coverage-heading" className="font-semibold">
          Coverage by brand
        </h3>
        <p className="text-sm text-muted-foreground">
          Polishes in the catalog, without accessories. A shared code answers everyone&apos;s scan; a learned one answers
          only the person who taught it.
        </p>
      </div>
      <PagedSection list={list} label="brands">
        {({ brands, totals }) =>
          totals.brands === 0 ? (
            <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">The catalog has no polishes yet.</p>
          ) : (
            <>
              <p className="text-sm" data-testid="barcode-totals">
                A scan finds <strong>{number(totals.shadesWithCode)}</strong> of{" "}
                {number(totals.shadesWithCode + totals.shadesWithoutCode)} polishes ({coveragePercent(totals)}%), by{" "}
                {number(totals.sharedCodes)} shared codes. People have taught the app {number(totals.learnedCodes)}{" "}
                codes of their own, for {number(totals.learnedShades)} polishes.
              </p>
              <div className="rounded-xl border border-border">
                <div aria-hidden className={`hidden border-b border-border px-3 py-2 text-xs font-medium text-muted-foreground ${GRID}`}>
                  <span>Brand</span>
                  {COLUMNS.map((column) => (
                    <span key={column.key} className="text-right">
                      {column.label}
                    </span>
                  ))}
                </div>
                <ul aria-label="Brands" className="divide-y divide-border">
                  {brands.map((brand) => (
                    <li key={brand.brandId} className={`px-3 py-2.5 text-sm ${GRID}`}>
                      <div className="mb-1.5 flex min-w-0 items-baseline justify-between gap-2 lg:mb-0 lg:block">
                        <p className="min-w-0 break-words font-medium">{brand.brand}</p>
                        <p className="shrink-0 text-xs text-muted-foreground">{coveragePercent(brand)}% found</p>
                      </div>
                      <dl className="grid grid-cols-2 gap-x-6 gap-y-0.5 lg:contents">
                        {COLUMNS.map((column) => (
                          <div key={column.key} className="flex justify-between gap-3 lg:block lg:text-right">
                            <dt className="text-muted-foreground lg:sr-only">{column.label}</dt>
                            <dd className="tabular-nums">{number(brand[column.key] as number)}</dd>
                          </div>
                        ))}
                      </dl>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )
        }
      </PagedSection>
    </section>
  );
}
