/** Browser titles: "Looks · SwatchWatch". The root layout sets the template. */
export const TITLE_TEMPLATE = "%s · SwatchWatch";

export function pageTitle(name: string): string {
  return TITLE_TEMPLATE.replace("%s", () => name);
}
