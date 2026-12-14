#!/usr/bin/env node
// Usage:
//   node scripts/import-roster.mjs master-list.csv                     (dry run: checks only)
//   node scripts/import-roster.mjs master-list.csv --out roster-import.sql
// Then paste roster-import.sql into the Supabase SQL editor and run it.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseRoster, toSql } from './roster-lib.mjs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const outIdx = args.indexOf('--out');
const out = outIdx >= 0 ? args[outIdx + 1] : null;

if (!file || (outIdx >= 0 && !out)) {
  console.error('Usage: node scripts/import-roster.mjs <master-list.csv> [--out roster-import.sql]');
  console.error('Export the Excel list first: File > Save As > CSV UTF-8.');
  process.exit(2);
}

const { rows, report } = parseRoster(readFileSync(file, 'utf8'));
if (report.fatal) { console.error(report.fatal); process.exit(1); }

const list = (items, fmt, max = 15) => {
  items.slice(0, max).forEach((i) => console.log('   ' + fmt(i)));
  if (items.length > max) console.log(`   ... and ${items.length - max} more`);
};

console.log(`\nRead ${report.rowsRead} rows from ${file}`);
console.log(`Using columns: ${Object.entries(report.columnsUsed).map(([k, v]) => `${v.toUpperCase()} -> ${k}`).join(', ')}`);
if (report.columnsIgnored.length) console.log(`Not imported on purpose: ${report.columnsIgnored.map((c) => c.toUpperCase()).join(', ')}`);
if (report.missingColumns.length) console.log(`WARNING: no column found for: ${report.missingColumns.join(', ')}`);
console.log(`\nReady to import: ${rows.length} ministers`);

if (report.blankName.length) { console.log(`\nSkipped ${report.blankName.length} row(s) with no name (lines ${report.blankName.slice(0, 15).join(', ')})`); }
if (report.duplicates.length) { console.log(`\nDropped ${report.duplicates.length} duplicate row(s) (same name and phone):`); list(report.duplicates, (d) => `line ${d.line}: ${d.name} (same as line ${d.sameAsLine})`); }
if (report.phoneProblems.length) { console.log(`\nPhone numbers to fix (${report.phoneProblems.length}); imported without that number:`); list(report.phoneProblems, (p) => `line ${p.line}: ${p.name}: ${p.problem}`); }
if (report.noPhone.length) { console.log(`\nNo phone number for ${report.noPhone.length} minister(s); leaders will not be able to call them for follow-up.`); }
if (report.sharedPhones.length) { console.log(`\nSame phone on more than one person (fine for family, but check):`); list(report.sharedPhones, (s) => `${s.phone}: ${s.people.map((p) => `${p.name} (line ${p.line})`).join(', ')}`, 8); }
if (report.namesTidied) console.log(`\nTidied spacing/capitals on ${report.namesTidied} name(s).`);

if (out) {
  writeFileSync(out, toSql(rows), { mode: 0o600 });
  console.log(`\nWrote ${out}. Paste it into the Supabase SQL editor. It contains personal data: do not commit or share it.`);
} else {
  console.log('\nDry run only. Add  --out roster-import.sql  to produce the import file.');
}
