// Pure helpers for turning the team leader's master list (CSV) into import-ready rows.
// No I/O here so it can be unit-tested.
//
// Master list headers: NAME, DOB, SEX, RESIDENCE, CONTACT, ADDRESS
// Imported:  NAME -> full_name, CONTACT -> phone/phone_alt, ADDRESS (village) -> village
// Ignored on purpose: DOB, SEX, RESIDENCE. The app does not need them, and holding
// less personal data (especially birth dates, which may belong to minors) is safer.

import { parse } from 'csv-parse/sync';

export const IMPORTED_COLUMNS = { name: ['name', 'full name', 'fullname'], contact: ['contact', 'phone', 'phone number', 'tel', 'telephone'], village: ['address', 'village'] };
export const IGNORED_COLUMNS = ['dob', 'sex', 'residence'];

const norm = (h) => String(h ?? '').replace(/^﻿/, '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Ugandan number from digits only -> "+256XXXXXXXXX", or null if it does not look right. */
function ugandaNumber(digits) {
  let d = digits.replace(/^00/, '');
  let national;
  if (d.length === 12 && d.startsWith('256')) national = d.slice(3);
  else if (d.length === 10 && d.startsWith('0')) national = d.slice(1);
  else if (d.length === 9) national = d;
  else return null;
  return /^[347]\d{8}$/.test(national) ? `+256${national}` : null;
}

/** One cell may hold several numbers ("0772..., 0701..." or "a / b"). */
export function normalizePhones(raw) {
  const text = String(raw ?? '').trim();
  if (!text || /^(n\/?a|none|nil|-+)$/i.test(text)) return { phones: [], problems: [] };
  const chunks = text.split(/[\/,;|\n]+|\s+(?:or|and|&)\s+/i).map((s) => s.trim()).filter(Boolean);
  const phones = [];
  const problems = [];
  for (const chunk of chunks) {
    const digits = chunk.replace(/\D/g, '');
    const one = ugandaNumber(digits);
    if (one) { phones.push(one); continue; }
    if (digits.length === 20) { // two 10-digit numbers run together
      const a = ugandaNumber(digits.slice(0, 10));
      const b = ugandaNumber(digits.slice(10));
      if (a && b) { phones.push(a, b); continue; }
    }
    problems.push(`unrecognised phone "${chunk}"`);
  }
  return { phones: [...new Set(phones)], problems };
}

const titleCase = (s) =>
  s.toLowerCase().replace(/(^|[\s\-'’])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());

/** Collapse whitespace; only title-case when the whole value is shouted in capitals. */
export function tidyText(raw) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s === s.toUpperCase() && /[A-Z]/.test(s) ? titleCase(s) : s;
}

/** Stable identity so re-importing the same list updates rows instead of duplicating them. */
export function importKey(fullName, primaryPhone) {
  const n = fullName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const p = (primaryPhone ?? '').replace(/\D/g, '').slice(-9);
  return `${n}|${p}`;
}

function sniffDelimiter(text) {
  const first = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? '';
  return (first.match(/;/g) ?? []).length > (first.match(/,/g) ?? []).length ? ';' : ',';
}

/**
 * Parse CSV text. Returns { rows, report }.
 * rows: [{ import_key, full_name, phone, phone_alt, village }]
 */
export function parseRoster(csvText) {
  const records = parse(csvText, {
    bom: true, columns: (hs) => hs.map(norm), skip_empty_lines: true,
    relax_column_count: true, trim: true, delimiter: sniffDelimiter(csvText),
  });
  const headers = records.length ? Object.keys(records[0]) : [];
  const find = (aliases) => headers.find((h) => aliases.includes(h));
  const col = { name: find(IMPORTED_COLUMNS.name), contact: find(IMPORTED_COLUMNS.contact), village: find(IMPORTED_COLUMNS.village) };

  const report = {
    rowsRead: records.length,
    columnsUsed: Object.fromEntries(Object.entries(col).filter(([, v]) => v)),
    columnsIgnored: headers.filter((h) => IGNORED_COLUMNS.includes(h)),
    missingColumns: Object.entries(col).filter(([, v]) => !v).map(([k]) => k),
    blankName: [], duplicates: [], phoneProblems: [], noPhone: [], sharedPhones: [], namesTidied: 0,
  };
  if (!col.name) return { rows: [], report: { ...report, fatal: 'No NAME column found. Headers seen: ' + headers.join(', ') } };

  const rows = [];
  const seen = new Map();
  const byPhone = new Map();
  records.forEach((rec, i) => {
    const line = i + 2; // header is line 1
    const rawName = String(rec[col.name] ?? '');
    const full_name = tidyText(rawName);
    if (!full_name) { report.blankName.push(line); return; }
    if (full_name !== rawName) report.namesTidied += 1;

    const { phones, problems } = normalizePhones(col.contact ? rec[col.contact] : '');
    problems.forEach((p) => report.phoneProblems.push({ line, name: full_name, problem: p }));
    if (phones.length === 0 && problems.length === 0) report.noPhone.push({ line, name: full_name });

    const key = importKey(full_name, phones[0]);
    if (seen.has(key)) { report.duplicates.push({ line, name: full_name, sameAsLine: seen.get(key) }); return; }
    seen.set(key, line);

    if (phones[0]) {
      if (!byPhone.has(phones[0])) byPhone.set(phones[0], []);
      byPhone.get(phones[0]).push({ line, name: full_name });
    }
    rows.push({
      import_key: key, full_name,
      phone: phones[0] ?? null, phone_alt: phones[1] ?? null,
      village: col.village ? tidyText(rec[col.village]) || null : null,
    });
  });
  for (const [phone, people] of byPhone) if (people.length > 1) report.sharedPhones.push({ phone, people });
  return { rows, report };
}

/** One transaction that upserts ministers + contacts. Run it in the Supabase SQL editor. */
export function toSql(rows) {
  const json = JSON.stringify(rows);
  const tag = '$roster$';
  if (json.includes(tag)) throw new Error('Roster data contains the SQL quote tag; refusing to generate SQL');
  return `-- Generated by scripts/import-roster.mjs. CONTAINS PERSONAL DATA: do not commit or share.
-- Safe to re-run: ministers are matched on a name+phone key and updated, never duplicated.
-- Ministers missing from a newer list are left as they are (deactivate them in the app).
begin;
with data as (
  select * from jsonb_to_recordset(${tag}${json}${tag}::jsonb)
    as x(import_key text, full_name text, phone text, phone_alt text, village text)
), upserted as (
  insert into public.ministers (full_name, import_key)
  select full_name, import_key from data
  on conflict (import_key) do update set full_name = excluded.full_name
  returning id, import_key
)
insert into public.minister_contacts (minister_id, phone, phone_alt, village)
select u.id, d.phone, d.phone_alt, d.village from upserted u join data d using (import_key)
on conflict (minister_id) do update
  set phone = excluded.phone, phone_alt = excluded.phone_alt, village = excluded.village;
commit;

select count(*) as ministers_in_roster from public.ministers;
`;
}
