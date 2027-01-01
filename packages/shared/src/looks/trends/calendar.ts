import { EDITORIAL_TREND_SETS } from "./editorial";
import { HOLIDAY_TREND_SETS } from "./holidays";
import type { MonthDay, TrendSet } from "./types";

/** Which written sets are current, by date and hemisphere. Dates are read in local time. */

export type Hemisphere = "north" | "south";

/** Months the written seasonal sets stay trustworthy after someone last reviewed them. */
export const TREND_REVIEW_MONTHS = 4;

/** Days per month, with 29 for February: a window that ends on Feb 29 covers Feb 28 in other years. */
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const key = ({ month, day }: MonthDay) => month * 100 + day;

/** The same point of the season half a year away; the 31st of a longer month is the last day there. */
function halfYearLater({ month, day }: MonthDay): MonthDay {
  const other = ((month + 5) % 12) + 1;
  return { month: other, day: Math.min(day, MONTH_DAYS[other - 1]) };
}

function isCurrent(set: TrendSet, date: Date, hemisphere: Hemisphere): boolean {
  if (!set.window) return true;
  const today = { month: date.getMonth() + 1, day: date.getDate() };
  // The windows are the north's: a southern January is asked about as a northern July.
  const at = key(set.kind === "season" && hemisphere === "south" ? halfYearLater(today) : today);
  const from = key(set.window.from);
  const to = key(set.window.to);
  return from <= to ? at >= from && at <= to : at >= from || at <= to;
}

export function currentTrendSets(sets: readonly TrendSet[], date: Date, hemisphere: Hemisphere): TrendSet[] {
  return sets.filter((set) => isCurrent(set, date, hemisphere));
}

/** The day the seasonal sets were last reviewed (`YYYY-MM-DD`), or null without any. */
export function lastSeasonReview(sets: readonly TrendSet[] = EDITORIAL_TREND_SETS): string | null {
  return sets.reduce<string | null>(
    (newest, set) => (set.kind === "season" && (newest === null || set.reviewedOn > newest) ? set.reviewedOn : newest),
    null
  );
}

/** Nobody has looked at the seasonal sets for more than `TREND_REVIEW_MONTHS`. */
export function areSeasonsStale(date: Date, sets: readonly TrendSet[] = EDITORIAL_TREND_SETS): boolean {
  const reviewed = lastSeasonReview(sets);
  if (!reviewed) return true;
  const [year, month, day] = reviewed.split("-").map(Number);
  // `Date` carries Oct 31 + 4 months into March, which only lengthens the time by a day or three.
  return date.getTime() >= new Date(year, month - 1 + TREND_REVIEW_MONTHS, day + 1).getTime();
}

/** The written sets to show: holidays first (they pass soonest), then the season unless it is stale. */
export function writtenTrendSets(date: Date, hemisphere: Hemisphere): TrendSet[] {
  return [
    ...currentTrendSets(HOLIDAY_TREND_SETS, date, hemisphere),
    ...(areSeasonsStale(date) ? [] : currentTrendSets(EDITORIAL_TREND_SETS, date, hemisphere)),
  ];
}

/**
 * Time zones south of the equator (IANA `zone.tab`), as the part after the region, plus the older
 * names browsers still report. `Australia/*` and `Antarctica/*` are all south.
 */
const SOUTHERN_ZONES: Record<string, string> = {
  Africa:
    "Blantyre Brazzaville Bujumbura Dar_es_Salaam Gaborone Harare Johannesburg Kigali Kinshasa Luanda Lubumbashi Lusaka Maputo Maseru Mbabane Nairobi Windhoek",
  America:
    "Araguaina Asuncion Bahia Belem Buenos_Aires Campo_Grande Catamarca Cordoba Coyhaique Cuiaba Eirunepe Fortaleza Guayaquil Jujuy La_Paz Lima Maceio Manaus Mendoza Montevideo Noronha Porto_Acre Porto_Velho Punta_Arenas Recife Rio_Branco Rosario Santarem Santiago Sao_Paulo",
  Asia: "Dili Jakarta Jayapura Makassar Pontianak",
  Atlantic: "South_Georgia St_Helena Stanley",
  Indian: "Antananarivo Chagos Christmas Cocos Comoro Kerguelen Mahe Mauritius Mayotte Reunion",
  Pacific:
    "Apia Auckland Bougainville Chatham Easter Efate Enderbury Fakaofo Fiji Funafuti Galapagos Gambier Guadalcanal Kanton Marquesas Nauru Niue Norfolk Noumea Pago_Pago Pitcairn Port_Moresby Rarotonga Samoa Tahiti Tongatapu Wallis",
};

/** The hemisphere of an IANA time zone; north when it is unknown. */
export function hemisphereOfTimeZone(timeZone: string | undefined): Hemisphere {
  const [region, ...rest] = (timeZone ?? "").split("/");
  if (region === "Australia" || region === "Antarctica" || (region === "America" && rest[0] === "Argentina")) return "south";
  return SOUTHERN_ZONES[region]?.split(" ").includes(rest.join("/")) ? "south" : "north";
}
