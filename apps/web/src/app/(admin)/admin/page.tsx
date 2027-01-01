"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Lock } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { AppShell } from "@/components/app-shell";
import { BrandSpinner } from "@/components/brand-spinner";
import { EmptyState } from "@/components/empty-state";
import { RequireAuth } from "@/components/require-auth";
import { useAuth, useDevAuth, useUnconfiguredAuth } from "@/hooks/use-auth";
import { ADMIN_TAB_INFO, ADMIN_TABS, type AdminTab, buildAdminTabSearch, getTabFromQuery } from "@/lib/admin-tabs";
import { buildMsalConfig } from "@/lib/msal-config";
import { cn } from "@/lib/utils";
import { AdminJobsContent } from "@/app/(app)/admin/jobs/page";
import { UsersTab } from "@/app/(admin)/admin/reference-data/components/users-tab";
import { BottleEvalTab } from "./reference-data/components/bottle-eval-tab";
import { BackfillsTab } from "./reference-data/components/backfills-tab";
import { BarcodesTab } from "./reference-data/components/barcodes/barcodes-tab";
import { ConfigTab } from "./reference-data/components/config-tab";
import { FeaturesTab } from "./reference-data/components/features-tab";
import { HexLabelingTab } from "./reference-data/components/hex-labeling-tab";
import { InvitesTab } from "./reference-data/components/invites-tab";
import { JobsTab } from "./reference-data/components/jobs-tab";
import { ProductCategoryPanel } from "./reference-data/components/product-category-panel";
import { ReviewQueueTab } from "./reference-data/components/review-queue-tab";
import { SettingsTab } from "./reference-data/components/settings-tab";
import { TrendsTab } from "./reference-data/components/trends-tab";
import { SourcesTab } from "./reference-data/components/sources/sources-tab";

const IS_DEV_BYPASS = process.env.NEXT_PUBLIC_AUTH_DEV_BYPASS === "true";
const HAS_B2C_CONFIG = buildMsalConfig() !== null;

export default function AdminPage() {
  if (IS_DEV_BYPASS) {
    return <DevAdminPage />;
  }

  if (!HAS_B2C_CONFIG) {
    return <UnconfiguredAdminPage />;
  }

  return <B2CAdminPage />;
}

function DevAdminPage() {
  const { isAdmin } = useDevAuth();
  return <AdminRoute isAdmin={isAdmin} />;
}

function B2CAdminPage() {
  const { isAdmin } = useAuth();
  return <AdminRoute isAdmin={isAdmin} />;
}

function UnconfiguredAdminPage() {
  const { isAdmin } = useUnconfiguredAuth();
  return <AdminRoute isAdmin={isAdmin} />;
}

function AdminRoute({ isAdmin }: { isAdmin: boolean }) {
  return (
    <RequireAuth>
      <AppShell>
        {isAdmin ? <AdminContent /> : <AdminAccessRequired />}
      </AppShell>
    </RequireAuth>
  );
}

function AdminAccessRequired() {
  return (
    <div className="space-y-2">
      <h1 className="heading-page">Admin</h1>
      <EmptyState
        icon={Lock}
        title="This page is for admins"
        description="Your account doesn't have admin access."
        actionLabel="Back to the dashboard"
        actionHref="/dashboard"
      />
    </div>
  );
}

function AdminContent() {
  return (
    <div className="space-y-4">
      <h1 className="heading-page">Admin</h1>
      {/* useSearchParams() needs a Suspense boundary under `output: "export"`: the prerendered
          HTML holds the fallback and the tabs render on the client, so the active tab never
          mismatches during hydration. */}
      <Suspense fallback={<BrandSpinner label="Loading admin console…" />}>
        <AdminTabs />
      </Suspense>
    </div>
  );
}

function AdminTabs() {
  const searchParams = useSearchParams();
  const activeTab = getTabFromQuery(searchParams.get("tab"));
  const [backfillsOpened, setBackfillsOpened] = useState(false);
  if (activeTab === "backfills" && !backfillsOpened) setBackfillsOpened(true);

  // Next.js syncs history.replaceState into useSearchParams(), so the URL is the tab state
  // (deep links and reloads reopen the same tab) without a router navigation.
  const selectTab = (tab: AdminTab) => {
    window.history.replaceState(null, "", buildAdminTabSearch(window.location.search, tab));
  };

  // A phone shows two or three of the tabs: keep the open one on screen, by scrolling only the strip.
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>('[data-state="active"]');
    if (!list || !active) return;
    const offset = active.getBoundingClientRect().left - list.getBoundingClientRect().left;
    list.scrollLeft += offset - (list.clientWidth - active.offsetWidth) / 2;
  }, [activeTab]);

  return (
    <TabsPrimitive.Root value={activeTab} onValueChange={(value) => selectTab(value as AdminTab)} className="space-y-4">
      <TabsPrimitive.List
        ref={listRef}
        aria-label="Admin sections"
        className="flex max-w-full items-center justify-start overflow-x-auto rounded-lg border bg-muted p-1 xl:inline-flex"
      >
        {ADMIN_TABS.map((tab) => (
          <TabsPrimitive.Trigger
            key={tab}
            value={tab}
            className={cn(
              "inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-md px-3 text-sm font-semibold transition-colors pointer-coarse:h-11",
              "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              "data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
            )}
          >
            {ADMIN_TAB_INFO[tab].label}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      <p className="text-sm text-muted-foreground">{ADMIN_TAB_INFO[activeTab].description}</p>

      <TabsPrimitive.Content value="configuration" className="outline-none">
        <ConfigTab />
      </TabsPrimitive.Content>

      <TabsPrimitive.Content value="settings" className="outline-none">
        <SettingsTab />
      </TabsPrimitive.Content>

      <TabsPrimitive.Content value="job-runs" className="outline-none">
        <JobsTab />
      </TabsPrimitive.Content>

      <TabsPrimitive.Content value="admin-jobs" className="outline-none">
        <AdminJobsContent />
      </TabsPrimitive.Content>

      <TabsPrimitive.Content value="sources" className="outline-none">
        <SourcesTab />
      </TabsPrimitive.Content>

      <TabsPrimitive.Content value="invites" className="outline-none">
        <InvitesTab />
      </TabsPrimitive.Content>

      <TabsPrimitive.Content value="barcodes" className="outline-none">
        <BarcodesTab />
      </TabsPrimitive.Content>

      <TabsPrimitive.Content value="features" className="outline-none">
        <FeaturesTab />
      </TabsPrimitive.Content>

      <TabsPrimitive.Content value="trends" className="outline-none">
        <TrendsTab />
      </TabsPrimitive.Content>

      <TabsPrimitive.Content value="users" className="outline-none">
        <UsersTab />
      </TabsPrimitive.Content>

      <TabsPrimitive.Content value="review-queue" className="space-y-8 outline-none">
        <ReviewQueueTab />
        <ProductCategoryPanel />
      </TabsPrimitive.Content>

      <TabsPrimitive.Content value="hex-labeling" className="outline-none">
        <HexLabelingTab />
      </TabsPrimitive.Content>

      <TabsPrimitive.Content value="bottle-eval" className="outline-none">
        <BottleEvalTab />
      </TabsPrimitive.Content>

      {/* Force-mounted once it has been opened, so the reports and the form stay as they were while another
          tab is open; not before, since it asks the server for the sources. */}
      <TabsPrimitive.Content forceMount={backfillsOpened || undefined} value="backfills" className="outline-none data-[state=inactive]:hidden">
        <BackfillsTab onOpenProductCategories={() => selectTab("review-queue")} />
      </TabsPrimitive.Content>
    </TabsPrimitive.Root>
  );
}
