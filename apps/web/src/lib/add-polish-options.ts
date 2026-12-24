/**
 * The three ways to add a polish, in the order every "+ Add Polish" action offers them: scanning
 * first (the main way in), then a spreadsheet import, then the manual form. Pure, so it is
 * unit-tested in Node; `components/add-polish-menu.tsx` adds the icons and renders the menu.
 */
import { RAPID_ADD_HREF } from "./app-nav";

export type AddPolishOptionId = "scan" | "import" | "manual";

export interface AddPolishOption {
  id: AddPolishOptionId;
  href: string;
  title: string;
  description: string;
}

export const ADD_POLISH_OPTIONS: readonly AddPolishOption[] = [
  {
    id: "scan",
    href: RAPID_ADD_HREF,
    title: "Scan a bottle",
    description: "Take a photo of the bottle and we find the shade.",
  },
  {
    id: "import",
    href: "/polishes/import",
    title: "Import a spreadsheet",
    description: "Bring a CSV from Google Sheets, Notion or another polish app.",
  },
  {
    id: "manual",
    href: "/polishes/new",
    title: "Add manually",
    description: "Type in the brand, shade and color yourself.",
  },
];

/** The option shown first and used wherever there is room for only one action. */
export const PRIMARY_ADD_POLISH_OPTION: AddPolishOption = ADD_POLISH_OPTIONS[0];
