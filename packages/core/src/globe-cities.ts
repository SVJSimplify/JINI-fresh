import { countryOf, regionOf } from './globe-regions.js';
/** Big cities all over the world: name, country, latitude, longitude, time zone. Labels, temperatures and air on the globe stand on them. */
const LIST = `Tokyo|Japan|35.68|139.69|Asia/Tokyo;Delhi|India|28.61|77.21|Asia/Kolkata;Shanghai|China|31.23|121.47|Asia/Shanghai;Sao Paulo|Brazil|-23.55|-46.63|America/Sao_Paulo;Mexico City|Mexico|19.43|-99.13|America/Mexico_City;Cairo|Egypt|30.04|31.24|Africa/Cairo;Mumbai|India|19.08|72.88|Asia/Kolkata;Beijing|China|39.9|116.4|Asia/Shanghai;Dhaka|Bangladesh|23.81|90.41|Asia/Dhaka;Osaka|Japan|34.69|135.5|Asia/Tokyo;New York|United States|40.71|-74.01|America/New_York;Karachi|Pakistan|24.86|67.01|Asia/Karachi;Buenos Aires|Argentina|-34.6|-58.38|America/Argentina/Buenos_Aires;Istanbul|Turkey|41.01|28.98|Europe/Istanbul;Kolkata|India|22.57|88.36|Asia/Kolkata;Lagos|Nigeria|6.52|3.38|Africa/Lagos;Kinshasa|DR Congo|-4.44|15.27|Africa/Kinshasa;Manila|Philippines|14.6|120.98|Asia/Manila;Rio de Janeiro|Brazil|-22.91|-43.17|America/Sao_Paulo;Guangzhou|China|23.13|113.26|Asia/Shanghai;Lahore|Pakistan|31.55|74.34|Asia/Karachi;Bengaluru|India|12.97|77.59|Asia/Kolkata;Moscow|Russia|55.76|37.62|Europe/Moscow;Paris|France|48.86|2.35|Europe/Paris;Chennai|India|13.08|80.27|Asia/Kolkata;Lima|Peru|-12.05|-77.04|America/Lima;Bangkok|Thailand|13.76|100.5|Asia/Bangkok;Seoul|South Korea|37.57|126.98|Asia/Seoul;Hyderabad|India|17.39|78.49|Asia/Kolkata;London|United Kingdom|51.51|-0.13|Europe/London;Tehran|Iran|35.69|51.39|Asia/Tehran;Chicago|United States|41.88|-87.63|America/Chicago;Ho Chi Minh City|Vietnam|10.82|106.63|Asia/Ho_Chi_Minh;Pune|India|18.52|73.86|Asia/Kolkata;Ahmedabad|India|23.02|72.57|Asia/Kolkata;Kuala Lumpur|Malaysia|3.14|101.69|Asia/Kuala_Lumpur;Hong Kong|China|22.32|114.17|Asia/Hong_Kong;Riyadh|Saudi Arabia|24.71|46.68|Asia/Riyadh;Baghdad|Iraq|33.31|44.37|Asia/Baghdad;Santiago|Chile|-33.45|-70.67|America/Santiago;Madrid|Spain|40.42|-3.7|Europe/Madrid;Toronto|Canada|43.65|-79.38|America/Toronto;Singapore|Singapore|1.35|103.82|Asia/Singapore;Los Angeles|United States|34.05|-118.24|America/Los_Angeles;Houston|United States|29.76|-95.37|America/Chicago;Dallas|United States|32.78|-96.8|America/Chicago;Miami|United States|25.76|-80.19|America/New_York;San Francisco|United States|37.77|-122.42|America/Los_Angeles;Seattle|United States|47.61|-122.33|America/Los_Angeles;Denver|United States|39.74|-104.99|America/Denver;Atlanta|United States|33.75|-84.39|America/New_York;Boston|United States|42.36|-71.06|America/New_York;Washington|United States|38.91|-77.04|America/New_York;Austin|United States|30.27|-97.74|America/Chicago;Honolulu|United States|21.31|-157.86|Pacific/Honolulu;Anchorage|United States|61.22|-149.9|America/Anchorage;Vancouver|Canada|49.28|-123.12|America/Vancouver;Montreal|Canada|45.5|-73.57|America/Toronto;Havana|Cuba|23.11|-82.37|America/Havana;Bogota|Colombia|4.71|-74.07|America/Bogota;Caracas|Venezuela|10.48|-66.9|America/Caracas;Quito|Ecuador|-0.18|-78.47|America/Guayaquil;La Paz|Bolivia|-16.49|-68.12|America/La_Paz;Reykjavik|Iceland|64.15|-21.94|Atlantic/Reykjavik;Dublin|Ireland|53.35|-6.26|Europe/Dublin;Lisbon|Portugal|38.72|-9.14|Europe/Lisbon;Barcelona|Spain|41.39|2.17|Europe/Madrid;Amsterdam|Netherlands|52.37|4.9|Europe/Amsterdam;Brussels|Belgium|50.85|4.35|Europe/Brussels;Berlin|Germany|52.52|13.41|Europe/Berlin;Munich|Germany|48.14|11.58|Europe/Berlin;Hamburg|Germany|53.55|9.99|Europe/Berlin;Frankfurt|Germany|50.11|8.68|Europe/Berlin;Zurich|Switzerland|47.38|8.54|Europe/Zurich;Rome|Italy|41.9|12.5|Europe/Rome;Milan|Italy|45.46|9.19|Europe/Rome;Vienna|Austria|48.21|16.37|Europe/Vienna;Prague|Czechia|50.08|14.44|Europe/Prague;Warsaw|Poland|52.23|21.01|Europe/Warsaw;Copenhagen|Denmark|55.68|12.57|Europe/Copenhagen;Stockholm|Sweden|59.33|18.07|Europe/Stockholm;Oslo|Norway|59.91|10.75|Europe/Oslo;Helsinki|Finland|60.17|24.94|Europe/Helsinki;Kyiv|Ukraine|50.45|30.52|Europe/Kyiv;Athens|Greece|37.98|23.73|Europe/Athens;Budapest|Hungary|47.5|19.04|Europe/Budapest;Bucharest|Romania|44.43|26.1|Europe/Bucharest;Jerusalem|Israel|31.77|35.21|Asia/Jerusalem;Dubai|United Arab Emirates|25.2|55.27|Asia/Dubai;Doha|Qatar|25.29|51.53|Asia/Qatar;Addis Ababa|Ethiopia|9.03|38.74|Africa/Addis_Ababa;Nairobi|Kenya|-1.29|36.82|Africa/Nairobi;Accra|Ghana|5.6|-0.19|Africa/Accra;Casablanca|Morocco|33.57|-7.59|Africa/Casablanca;Algiers|Algeria|36.74|3.09|Africa/Algiers;Khartoum|Sudan|15.5|32.56|Africa/Khartoum;Johannesburg|South Africa|-26.2|28.05|Africa/Johannesburg;Cape Town|South Africa|-33.92|18.42|Africa/Johannesburg;Luanda|Angola|-8.84|13.23|Africa/Luanda;Antananarivo|Madagascar|-18.88|47.51|Indian/Antananarivo;Tashkent|Uzbekistan|41.3|69.24|Asia/Tashkent;Almaty|Kazakhstan|43.22|76.85|Asia/Almaty;Kathmandu|Nepal|27.72|85.32|Asia/Kathmandu;Colombo|Sri Lanka|6.93|79.85|Asia/Colombo;Yangon|Myanmar|16.87|96.2|Asia/Yangon;Hanoi|Vietnam|21.03|105.85|Asia/Ho_Chi_Minh;Jakarta|Indonesia|-6.21|106.85|Asia/Jakarta;Taipei|Taiwan|25.03|121.57|Asia/Taipei;Novosibirsk|Russia|55.01|82.93|Asia/Novosibirsk;Vladivostok|Russia|43.12|131.89|Asia/Vladivostok;Perth|Australia|-31.95|115.86|Australia/Perth;Darwin|Australia|-12.46|130.84|Australia/Darwin;Brisbane|Australia|-27.47|153.03|Australia/Brisbane;Sydney|Australia|-33.87|151.21|Australia/Sydney;Melbourne|Australia|-37.81|144.96|Australia/Melbourne;Auckland|New Zealand|-36.85|174.76|Pacific/Auckland;Suva|Fiji|-18.14|178.44|Pacific/Fiji;Port Moresby|Papua New Guinea|-9.44|147.18|Pacific/Port_Moresby;Nuuk|Greenland|64.18|-51.72|America/Nuuk`;

/** Where most planes of a continent are. */
const HUBS: Record<string, string> = { Europe: 'London|Frankfurt|Madrid|Rome|Stockholm|Istanbul', Asia: 'Tokyo|Shanghai|Delhi|Singapore|Dubai|Bangkok' };
/** A continent is no place one can look at closely. These cities stand for it: the big ones, well apart. */
export function citiesFor(said: string, countries = true): string[] {
  if (cityOf(said)) return [];
  const region = regionOf(said);
  const land = countryOf(said.trim().replace(/^the /i, '')).toLowerCase();
  const hubs = region && HUBS[region.name]?.split('|').flatMap((n) => cityOf(n) ?? []);
  if (hubs) return hubs.map((c) => `${c.name}, ${c.country}`);
  const all = CITIES.filter((c) => (region ? region.has(c.country) : countries && c.country.toLowerCase() === land));
  if (!region && all.length < 2) return [];
  const [most, far] = region ? [6, 500] : [4, 350];
  const out: City[] = [];
  for (const c of all) if (out.length < most && out.every((o) => Math.hypot((o.lat - c.lat) * 111, (o.lon - c.lon) * 111 * Math.cos((c.lat * Math.PI) / 180)) > far)) out.push(c);
  return out.map((c) => `${c.name}, ${c.country}`);
}

export interface City {
  name: string;
  country: string;
  lat: number;
  lon: number;
  tz: string;
}
export const CITIES: City[] = LIST.split(';').map((l) => {
  const [name, country, lat, lon, tz] = l.split('|') as [string, string, string, string, string];
  return { name, country, lat: Number(lat), lon: Number(lon), tz };
});
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z ]/g, '').trim();
/** What people say instead of the name on the map. */
const ALSO: Record<string, string> = { bangalore: 'Bengaluru', 'new delhi': 'Delhi', bombay: 'Mumbai', madras: 'Chennai', calcutta: 'Kolkata', nyc: 'New York', 'new york city': 'New York', la: 'Los Angeles', sf: 'San Francisco', saigon: 'Ho Chi Minh City', kiev: 'Kyiv', 'washington dc': 'Washington', munchen: 'Munich' };
export const cityOf = (name: string): City | undefined => {
  const n = plain(name.split(',')[0]!);
  const want = plain(ALSO[n] ?? n);
  return CITIES.find((c) => plain(c.name) === want && (!name.includes(',') || plain(name.split(',').at(-1)!) === plain(c.country)));
};
