// Must stay first: the Application Insights SDK has to start before `pg`, `http`,
// etc. are loaded so their dependency calls are auto-instrumented and correlated
// with the host's request (operation_Id).
import './lib/telemetry';
import { printConsoleObjectsOnOneLine } from './lib/console-log';
import { enableRuntimeSettings } from './lib/runtime-settings';

printConsoleObjectsOnOneLine();
// Only the running app reads the admin's setting overrides (lib/runtime-settings.ts); a test that
// loads a single handler does not come through here.
enableRuntimeSettings();

export * from './functions/auth';
export * from './functions/admin-users';
export * from './functions/admin-shade-review';
export * from './functions/admin-product-category';
export * from './functions/admin-shade-finishes';
export * from './functions/admin-reference';
export * from './functions/capture';
export * from './functions/capture-undo';
export * from './functions/catalog';
export * from './functions/catalog-stats';
export * from './functions/config-flags';
export * from './functions/feature-flags-admin';
export * from './functions/dupes';
export * from './functions/gap-squares';
export * from './functions/nearest-colors';
export * from './functions/hex-labels';
export * from './functions/images';
export * from './functions/image-variants-admin';
export * from './functions/gallery-dedupe-admin';
export * from './functions/hex-remeasure-admin';
export * from './functions/hex-reread-admin';
export * from './functions/source-images-admin';
export * from './functions/barcodes-admin';
export * from './functions/makeupapi-dedupe-admin';
export * from './functions/name-duplicates-admin';
export * from './functions/brand-store-rejected-admin';
export * from './functions/inventory-admin';
export * from './functions/shade-sources-admin';
export * from './functions/sources-admin';
export * from './functions/settings-admin';
export * from './functions/brands-admin';
export * from './functions/bottle-eval-admin';
export * from './functions/product-data-admin';
export * from './functions/ingestion-worker';
export * from './functions/ingestion-ai-batch-poller';
export * from './functions/ingestion-jobs-admin';
export * from './functions/batch-files-admin';
export * from './functions/ingestion-stranded-sweep';
export * from './functions/ingestion';
export * from './functions/catalog-transfer-admin';
export * from './functions/nail-photos';
export * from './functions/orphan-media-sweep';
export * from './functions/capture-frame-sweep';
export * from './functions/capture-sessions-admin';
export * from './functions/capture-auto-add';
export * from './functions/catalog-refresh';
export * from './functions/manicures';
export * from './functions/manicure-photos';
export * from './functions/polishes';
export * from './functions/polish-imports';
export * from './functions/private-matches';
export * from './functions/reference';
export * from './functions/stats';
export * from './functions/storage-places';
export * from './functions/voice';
export * from './functions/wishlist-share';
export * from './functions/looks';
export * from './functions/look-trends';
export * from './functions/look-share';
export * from './functions/account';
export * from './functions/email-sender';
export * from './functions/email-unsubscribe';
export * from './functions/invitations-admin';
