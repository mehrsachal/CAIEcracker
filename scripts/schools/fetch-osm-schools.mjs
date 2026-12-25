// Builds schools.csv for Admin > Moderation > Import schools, from OpenStreetMap (Overpass API).
// Data © OpenStreetMap contributors, available under the Open Database Licence (ODbL). Keep the credit
// line wherever the list is shown or shared ("School list © OpenStreetMap contributors").
//
// Run on any computer with Node 18+ and internet:   node scripts/schools/fetch-osm-schools.mjs > schools.csv
// Optional: COUNTRIES=PK,AE node ... to fetch only some countries. Free; no key needed. Be polite: one
// request at a time with a pause between countries (the public Overpass server asks for this).
//
// Kept small on purpose: secondary schools only (isced:level 2/3, or a secondary/high/college/grammar/
// O and A Level name), with a name, capped per country. Nothing is invented; every row is an OSM object.

const ENDPOINT = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const ALL = { PK: 4000, AE: 600, SA: 900, QA: 300, OM: 300, KW: 300, BH: 200, EG: 1200, MY: 1200, LK: 900, BD: 1500 };
const pick = (process.env.COUNTRIES || Object.keys(ALL).join(',')).split(',').map((c) => c.trim().toUpperCase()).filter((c) => ALL[c]);

const SECONDARY_NAME = /(secondary|high school|higher secondary|grammar|college|academy|lyceum|international|cambridge|o\s*level|a\s*level|sixth form|cadet|public school|convent|beaconhouse|city school|roots|lgs|aitchison|dps|british|american school|matriculation|متوسطة|ثانوية|ثانوي|madrasah? (menengah|tsanawiyah|aliyah)|sekolah menengah|smk|sms|smka|maktab)/i;
const NOT_SCHOOL = /(driving|dance|music|beauty|cooking|swim|tuition|coaching|nursery|kindergarten|montessori|day ?care|pre-?school|primary)/i;

function query(cc) {
  return `[out:json][timeout:180];
area["ISO3166-1"="${cc}"][admin_level=2]->.a;
(
  nwr["amenity"="school"]["name"](area.a);
  nwr["amenity"="college"]["name"](area.a);
);
out center tags;`;
}

const csvCell = (v) => {
  const s = String(v ?? '').replace(/[\r\n]+/g, ' ').trim();
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function fetchCountry(cc) {
  for (let tryNo = 1; tryNo <= 3; tryNo++) {
    const res = await fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'school-list-seed/1.0' },
      body: 'data=' + encodeURIComponent(query(cc)) });
    if (res.ok) return (await res.json()).elements || [];
    console.error(`${cc}: HTTP ${res.status}, try ${tryNo}`);
    await new Promise((r) => setTimeout(r, 30000 * tryNo));
  }
  return [];
}

function score(t) {
  const name = t['name:en'] || t.name || '';
  const isced = String(t['isced:level'] || '');
  let s = 0;
  if (/(^|;|-)\s*[23]\b/.test(isced)) s += 3;
  if (/secondary|high|upper/i.test(t.school || t['school:type'] || '')) s += 2;
  if (SECONDARY_NAME.test(name) || SECONDARY_NAME.test(t.name || '')) s += 2;
  if (t.amenity === 'college') s += 1;
  if (t.website || t['contact:website']) s += 1;
  if (t['addr:city']) s += 1;
  return s;
}

console.log('osm_id,name,city,country');
for (const cc of pick) {
  const els = await fetchCountry(cc);
  const seen = new Set();
  const rows = [];
  for (const e of els) {
    const t = e.tags || {};
    const name = t['name:en'] || t.name;
    if (!name || name.length < 4 || name.length > 120) continue;
    if (NOT_SCHOOL.test(name)) continue;
    const s = score(t);
    if (s < 2) continue; // not clearly a secondary school
    const city = t['addr:city'] || t['is_in:city'] || t['addr:town'] || '';
    const key = (name + '|' + city).toLowerCase().replace(/[^a-z0-9|]+/g, '');
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ id: e.type[0] + e.id, name, city, s });
  }
  rows.sort((a, b) => b.s - a.s || a.name.localeCompare(b.name));
  for (const r of rows.slice(0, ALL[cc])) console.log([r.id, r.name, r.city, cc].map(csvCell).join(','));
  console.error(`${cc}: ${els.length} OSM schools, ${Math.min(rows.length, ALL[cc])} kept`);
  await new Promise((r) => setTimeout(r, 15000));
}
