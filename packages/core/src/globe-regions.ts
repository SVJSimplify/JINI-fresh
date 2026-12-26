/** Which countries people mean by a part of the world. As adsbdb writes them, in small letters. */
const LIST: Record<string, string> = {
  scandinavia: 'sweden norway denmark finland iceland',
  gulf: 'united_arab_emirates qatar bahrain kuwait oman saudi_arabia',
  'middle east': 'united_arab_emirates qatar bahrain kuwait oman saudi_arabia iran iraq israel jordan lebanon syria yemen palestine turkey turkiye türkiye egypt cyprus',
  'south asia': 'india pakistan bangladesh sri_lanka nepal bhutan maldives afghanistan',
  'southeast asia': 'thailand vietnam viet_nam malaysia singapore indonesia philippines cambodia laos myanmar brunei timor-leste',
  'east asia': 'japan china south_korea north_korea taiwan hong_kong macau macao mongolia',
  'central asia': 'kazakhstan uzbekistan turkmenistan kyrgyzstan tajikistan',
  europe: 'albania andorra austria belarus belgium bosnia_and_herzegovina bulgaria croatia cyprus czech_republic czechia denmark estonia faroe_islands finland france germany gibraltar greece guernsey hungary iceland ireland isle_of_man italy jersey kosovo latvia liechtenstein lithuania luxembourg malta moldova monaco montenegro netherlands north_macedonia macedonia norway poland portugal romania russia russian_federation san_marino serbia slovakia slovenia spain svalbard sweden switzerland ukraine united_kingdom',
  africa: 'algeria angola benin botswana burkina_faso burundi cameroon cape_verde central_african_republic chad comoros congo democratic_republic_of_the_congo djibouti egypt equatorial_guinea eritrea eswatini ethiopia gabon gambia ghana guinea guinea-bissau ivory_coast cote_d\'ivoire côte_d\'ivoire kenya lesotho liberia libya madagascar malawi mali mauritania mauritius mayotte morocco mozambique namibia niger nigeria reunion réunion rwanda senegal seychelles sierra_leone somalia south_africa south_sudan sudan tanzania togo tunisia uganda western_sahara zambia zimbabwe',
  'north america': 'united_states canada mexico greenland bermuda bahamas cuba jamaica haiti dominican_republic puerto_rico barbados trinidad_and_tobago aruba curacao curaçao guadeloupe martinique saint_lucia antigua_and_barbuda grenada cayman_islands turks_and_caicos_islands guatemala belize honduras el_salvador nicaragua costa_rica panama',
  'south america': 'argentina bolivia brazil chile colombia ecuador french_guiana guyana paraguay peru suriname uruguay venezuela',
  oceania: 'australia new_zealand fiji papua_new_guinea samoa tonga vanuatu solomon_islands new_caledonia french_polynesia guam palau micronesia kiribati nauru tuvalu cook_islands'
};
const REGIONS = new Map(Object.entries(LIST).map(([k, v]) => [k, new Set(v.split(' ').map((c) => c.replace(/_/g, ' ')))]));
const all = (...k: string[]) => new Set(k.flatMap((x) => [...REGIONS.get(x)!]));
REGIONS.set('asia', all('middle east', 'south asia', 'southeast asia', 'east asia', 'central asia'));
for (const c of ['egypt', 'cyprus']) REGIONS.get('asia')!.delete(c);
REGIONS.set('america', all('north america', 'south america'));

const SAME: [RegExp, string][] = [
  [/^(?:the )?(?:continent of |rest of )?(europe|asia|africa|scandinavia|oceania)(?:an? (?:countries|cities))?$/, '$1'],
  [/^(?:the )?european (?:union|countries|cities|airports)$|^the eu$|^eu$/, 'europe'],
  [/^(?:the )?asian (?:countries|cities|airports)$/, 'asia'],
  [/^(?:the )?african (?:countries|cities|airports)$/, 'africa'],
  [/^(?:the )?(?:middle|near) east$/, 'middle east'],
  [/^(?:the )?(?:persian |arabian )?gulf(?: states| countries)?$/, 'gulf'],
  [/^(?:the )?(north|south) america$/, '$1 america'],
  [/^(?:the )?americas$/, 'america'],
  [/^(?:the )?south[- ]?east(?:ern)? asia$/, 'southeast asia'],
  [/^(?:the )?(south|east|central)(?:ern)? asia$/, '$1 asia'],
  [/^australasia$|^(?:the )?pacific$/, 'oceania'],
  [/^(?:the )?nordics?(?: countries)?$/, 'scandinavia']
];
/** What people call a country, and how it is written in the data. */
const COUNTRY: [RegExp, string][] = [
  [/^(?:the )?(?:us|usa|u\.s\.?a?\.?|states|united states(?: of america)?|america)$/, 'united states'],
  [/^(?:the )?(?:uk|u\.k\.?|britain|great britain|england|scotland|wales)$/, 'united kingdom'],
  [/^(?:the )?(?:uae|u\.a\.e\.?|emirates)$/, 'united arab emirates'],
  [/^holland$/, 'netherlands'],
  [/^korea$/, 'south korea']
];

/** The countries of a part of the world, or undefined when it is not one. "America" alone is the country. */
export function regionOf(said: string): { name: string; has(country: string): boolean } | undefined {
  const s = said.trim().toLowerCase().replace(/\s+/g, ' ');
  if (COUNTRY.some(([r]) => r.test(s))) return undefined;
  for (const [r, to] of SAME) {
    if (!r.test(s)) continue;
    const name = s.replace(r, to);
    const set = REGIONS.get(name)!;
    return { name: name.replace(/\b(?!of)\w/g, (c) => c.toUpperCase()), has: (c) => set.has(c.trim().toLowerCase()) };
  }
  return undefined;
}
export const countryOf = (said: string): string => COUNTRY.find(([r]) => r.test(said.trim().toLowerCase()))?.[1] ?? said;
