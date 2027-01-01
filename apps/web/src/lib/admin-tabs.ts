export const ADMIN_TABS = ["configuration", "settings", "job-runs", "admin-jobs", "sources", "invites", "barcodes", "features", "trends", "users", "review-queue", "hex-labeling", "bottle-eval", "backfills"] as const;

export type AdminTab = (typeof ADMIN_TABS)[number];

/** Each tab's name and what it is for, shown under the tab strip while it is open. */
export const ADMIN_TAB_INFO: Record<AdminTab, { label: string; description: string }> = {
  configuration: { label: "Configuration", description: "The finishes and color harmonies the app offers, and the spellings that map to each finish." },
  settings: { label: "Settings", description: "Feature switches and limits you can change without a deploy." },
  "job-runs": { label: "Job Runs", description: "The history of every ingestion job. To start one, use Admin Jobs." },
  "admin-jobs": { label: "Admin Jobs", description: "Start ingestion jobs, watch them run and read their logs." },
  sources: { label: "Sources", description: "Every store and data source: its permission, and whether it is on." },
  invites: { label: "Invites", description: "Invite people to the beta, and see who has joined." },
  barcodes: { label: "Barcodes", description: "Which polishes a scan can find, by brand, and the correction of a wrong code." },
  features: { label: "Features", description: "Which parts of the app are on, and who sees them." },
  trends: { label: "Trends", description: "What Trending now in Looks shows today, and which sets are due for a review." },
  users: { label: "User Management", description: "Find, suspend and merge accounts." },
  "review-queue": { label: "Review Queue", description: "Shades people added themselves, and the category of any shade." },
  "hex-labeling": { label: "Hex Labeling", description: "Pick the true color of a polish from its pictures, to test color detection." },
  "bottle-eval": { label: "Bottle Eval", description: "Photograph labeled bottles as private samples, to test bottle recognition." },
  backfills: { label: "Backfills", description: "Repair jobs for the catalog, each with a dry run." },
};

export const DEFAULT_ADMIN_TAB: AdminTab = "configuration";

/** Maps the `?tab=` query value to a known admin tab, falling back to Configuration. */
export function getTabFromQuery(value: string | null): AdminTab {
  return (ADMIN_TABS as readonly string[]).includes(value ?? "") ? (value as AdminTab) : DEFAULT_ADMIN_TAB;
}

/** Returns the `?…` search string for `tab`, keeping any other query params. */
export function buildAdminTabSearch(currentSearch: string, tab: AdminTab): string {
  const params = new URLSearchParams(currentSearch);
  params.set("tab", tab);
  return `?${params.toString()}`;
}
