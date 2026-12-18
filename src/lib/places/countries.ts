import { COUNTRY_NAMES } from "./data";

/**
 * The countries a delivery may go to, for the order forms' "Shteti" list and the AI's reading of it: ISO 3166-1
 * alpha-2 codes, Kosovo as XK. Names come from the runtime (Albanian), so no country name is kept here.
 */
const CODES = ("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ "
  + "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR "
  + "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP "
  + "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT "
  + "MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW "
  + "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG "
  + "UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW").split(" ");
export const COUNTRY_CODES: ReadonlySet<string> = new Set(CODES);

export type CountryOption = { code: string; name: string };
let cached: CountryOption[] | null = null;
/** Every country by its Albanian name, the platform's own countries (Albania, Kosovo, North Macedonia) first. */
export function countryOptions(): CountryOption[] {
  if (cached) return cached;
  const names = new Intl.DisplayNames(["sq"], { type: "region" });
  const named = CODES.map(code => ({ code, name: names.of(code) ?? code }));
  const first = Object.keys(COUNTRY_NAMES);
  cached = [
    ...first.flatMap(code => named.filter(c => c.code === code)),
    ...named.filter(c => !first.includes(c.code)).sort((a, b) => a.name.localeCompare(b.name, "sq")),
  ];
  return cached;
}
/** The Albanian name of a known country code, null otherwise. */
export const countryName = (code: string) => countryOptions().find(c => c.code === code)?.name ?? null;
