import {
  CalendarHeart,
  CircleUserRound,
  Droplets,
  Grid2x2,
  ImageUp,
  LayoutDashboard,
  Package,
  Palette,
  PlusCircle,
  ScanBarcode,
  ShieldCheck,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import type { AppNavId } from "@/lib/app-nav";

const NAV_ICONS: Record<AppNavId, LucideIcon> = {
  dashboard: LayoutDashboard,
  polishes: Droplets,
  "rapid-add": ScanBarcode,
  looks: WandSparkles,
  search: Palette,
  match: ImageUp,
  gaps: Grid2x2,
  places: Package,
  manis: CalendarHeart,
  new: PlusCircle,
  admin: ShieldCheck,
  account: CircleUserRound,
};

/** The icon of a place in the navigation, the same in the sidebar, the phone's bar and its menu. */
export function NavIcon({ id, className }: { id: AppNavId; className?: string }) {
  const Icon = NAV_ICONS[id];
  return <Icon className={className} aria-hidden="true" />;
}
