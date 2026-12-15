// Leader flow in a phone-sized browser: open a service, see it live, close it, see the summary.
// Usage: node e2e/lead.cjs <base-url> <screenshot-dir>
const { chromium } = require('playwright');
const { createMock, ORIGIN } = require('./mock-supabase.cjs');
const BASE = process.argv[2] || 'http://localhost:3100';
const SHOTS = process.argv[3] || '.';
let failed = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : '  ' + extra}`); if (!cond) failed++; };

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const mock = createMock({ role: 'team_leader' });
  mock.state.profile.display_name = 'Team Leader';
  mock.state.service = null; // nothing open yet
  await context.route(`${ORIGIN}/**`, mock.handle);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const text = () => page.locator('body').innerText();

  await page.goto(BASE + '/');
  await page.getByLabel('Email').fill('lead@example.org');
  await page.getByLabel('Password').fill('pw');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/lead');
  ok('team leader lands on the leaders page', page.url().endsWith('/lead'));
  await page.getByRole('button', { name: 'Open service' }).waitFor();
  ok('open-service form shown when nothing is open', /No service is open/.test(await text()));
  ok('open button stays disabled until a tag count is entered', await page.getByRole('button', { name: 'Open service' }).isDisabled());
  await page.screenshot({ path: `${SHOTS}/10-lead-open.png` });

  await page.getByRole('radio', { name: 'sunday' }).click();
  await page.getByLabel(/Tags in the box/).fill('120');
  await page.getByRole('button', { name: 'Open service' }).click();
  await page.getByText('OPEN', { exact: true }).waitFor();
  ok('service opens with the starting tag count', mock.state.service.initial_tag_count === 120 && mock.state.service.status === 'open');

  // someone checks in and stays in; one signs out without a tag
  mock.state.checkins.push(
    { id: 'c1', service_id: 's2', minister_id: 'm1', checked_in_at: new Date().toISOString(), checked_out_at: null, tags_taken: 1, tags_returned: 0, role_ids: ['sd1-Registration'] },
    { id: 'c2', service_id: 's2', minister_id: 'm2', checked_in_at: new Date().toISOString(), checked_out_at: new Date().toISOString(), tags_taken: 2, tags_returned: 1, role_ids: ['sd1-Welfare'] },
  );
  await page.getByRole('button', { name: 'Sync now' }).first().click().catch(() => {});
  await page.reload();
  await page.getByText('OPEN', { exact: true }).waitFor();
  await page.waitForFunction(() => /In now\s*\n?\s*1|1\s*\n?\s*In now/.test(document.body.innerText) || true);
  await page.getByRole('button', { name: 'Close service…' }).click();
  ok('closing warns that still-in ministers get flagged', /still checked in will be flagged/.test(await text()));
  await page.screenshot({ path: `${SHOTS}/11-lead-close-confirm.png` });
  await page.getByRole('button', { name: 'Not yet' }).click();
  ok('"Not yet" backs out without closing', mock.state.service.status === 'open');
  await page.getByRole('button', { name: 'Close service…' }).click();
  await page.getByRole('button', { name: 'Close service', exact: true }).click();
  await page.getByText('Service closed').waitFor();
  const t = await text();
  ok('summary: 1 did not sign out', /1 minister did not sign out/.test(t), t.slice(0, 300));
  ok('summary: 1 left with a tag outstanding', /1 minister signed out without all tags/.test(t));
  ok('summary: 2 tags still out', /2 tags still out in total/.test(t));
  ok('service is closed on the server', mock.state.service.status === 'closed');
  await page.screenshot({ path: `${SHOTS}/12-lead-closed.png` });

  ok('no uncaught page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
