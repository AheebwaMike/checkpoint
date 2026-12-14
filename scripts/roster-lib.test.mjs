import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizePhones, tidyText, importKey, parseRoster, toSql } from './roster-lib.mjs';

test('phone formats common in Uganda normalise to E.164', () => {
  const cases = {
    '0772123456': ['+256772123456'],
    '0772 123 456': ['+256772123456'],
    '+256 772 123 456': ['+256772123456'],
    '256772123456': ['+256772123456'],
    '00256772123456': ['+256772123456'],
    '772123456': ['+256772123456'],
    '0772-123-456': ['+256772123456'],
    '0772123456 / 0701234567': ['+256772123456', '+256701234567'],
    '0772123456, 0701234567': ['+256772123456', '+256701234567'],
    '07721234560701234567': ['+256772123456', '+256701234567'],
    '0772123456 or 0772123456': ['+256772123456'], // de-duplicated
  };
  for (const [raw, want] of Object.entries(cases)) assert.deepEqual(normalizePhones(raw).phones, want, raw);
});

test('empty and N/A phones are not problems; junk is', () => {
  for (const raw of ['', '  ', 'N/A', 'n/a', 'none', '-', null, undefined]) {
    assert.deepEqual(normalizePhones(raw), { phones: [], problems: [] }, String(raw));
  }
  assert.equal(normalizePhones('12345').problems.length, 1);
  assert.equal(normalizePhones('0272123456').problems.length, 1); // 2xx is not a valid prefix
  assert.deepEqual(normalizePhones('12345 / 0772123456').phones, ['+256772123456']);
});

test('names: whitespace collapsed, capitals tidied only when shouted', () => {
  assert.equal(tidyText('  Test   Person '), 'Test Person');
  assert.equal(tidyText('NAKATO JANE'), 'Nakato Jane');
  assert.equal(tidyText("O'BRIEN-SMITH"), "O'Brien-Smith");
  assert.equal(tidyText('McDonald'), 'McDonald'); // mixed case left alone
  assert.equal(tidyText(''), '');
});

test('import key ignores spacing, case and phone formatting', () => {
  assert.equal(importKey('Test  Person', '+256700000001'), importKey('test person', '0700000001'.replace(/^0/, '+256')));
  assert.notEqual(importKey('Test Person', '+256700000001'), importKey('Test Person', '+256700000002'));
});

test('sample roster: real headers, BOM, quotes, duplicates and problems', () => {
  const csv = '﻿' + readFileSync(new URL('./fixtures/roster-sample.csv', import.meta.url), 'utf8');
  const { rows, report } = parseRoster(csv);

  assert.deepEqual(Object.keys(report.columnsUsed).sort(), ['contact', 'name', 'village']);
  assert.deepEqual(report.columnsIgnored.sort(), ['dob', 'residence', 'sex']);
  assert.equal(report.rowsRead, 11);
  assert.equal(rows.length, 9); // 11 rows - 1 blank name - 1 duplicate
  assert.deepEqual(report.blankName, [7]);
  assert.equal(report.duplicates.length, 1);
  assert.equal(report.duplicates[0].line, 9);
  assert.equal(report.phoneProblems.length, 1);
  assert.equal(report.phoneProblems[0].name, 'Test Person Seven');
  assert.equal(report.noPhone.length, 1); // Test Person Five
  assert.equal(report.sharedPhones.length, 1);
  assert.equal(report.namesTidied, 2); // "TEST PERSON TWO" and the one with stray spaces

  const byName = Object.fromEntries(rows.map((r) => [r.full_name, r]));
  assert.equal(byName['Test Person Two'].phone, '+256700000002');
  assert.equal(byName['Test Person Two'].village, 'Nakawa');
  assert.equal(byName['Test Person Three'].phone, '+256700000003');
  assert.equal(byName['Test Person Four'].phone_alt, '+256700000014');
  assert.equal(byName['Test Person, Eight'].phone_alt, '+256700000018');
  assert.equal(byName['Test Person Nine'].village, null);
  assert.equal(byName['Test Person Seven'].phone, null);
});

test('DOB, SEX and RESIDENCE never reach the output', () => {
  const csv = readFileSync(new URL('./fixtures/roster-sample.csv', import.meta.url), 'utf8');
  const { rows } = parseRoster(csv);
  for (const r of rows) assert.deepEqual(Object.keys(r).sort(), ['full_name', 'import_key', 'phone', 'phone_alt', 'village']);
  const sql = toSql(rows);
  for (const leaked of ['01/02/1990', '1990', 'Hostel', 'Family home', 'Rented']) assert.ok(!sql.includes(leaked), leaked);
});

test('semicolon-delimited exports and alternative headers are understood', () => {
  const { rows, report } = parseRoster('Full Name;Phone;Village\nAnna Test;0700000001;Luzira\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].phone, '+256700000001');
  assert.equal(report.missingColumns.length, 0);
});

test('a file with no NAME column fails loudly', () => {
  const { rows, report } = parseRoster('Foo,Bar\n1,2\n');
  assert.equal(rows.length, 0);
  assert.match(report.fatal, /No NAME column/);
});

test('generated SQL survives quotes and dollar signs in names', () => {
  const sql = toSql([{ import_key: "k", full_name: "D'Souza $x$ \"Q\"", phone: null, phone_alt: null, village: null }]);
  assert.ok(sql.includes("D'Souza $x$"));
  assert.throws(() => toSql([{ import_key: 'k', full_name: 'bad $roster$ name', phone: null, phone_alt: null, village: null }]));
});
