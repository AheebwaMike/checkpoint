// Laptop-sized desk test: search, keyboard actions, and desktop sign-out.
// Usage: node e2e/desktop.cjs <base-url> <screenshot-dir>
const { chromium } = require('playwright');
const { createMock, ORIGIN } = require('./mock-supabase.cjs');

const BASE = process.argv[2] || 'http://localhost:3100';
const SHOTS = process.argv[3] || '.';
let failed = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : '  ' + extra}`);
  if (!cond) failed++;
};

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const mock = createMock({ role: 'desk' });
  await context.route(`${ORIGIN}/**`, mock.handle);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  const search = () => page.getByPlaceholder('Find a minister to check in…');

  await page.goto(BASE + '/');
  await page.getByLabel('Email').fill('desk@example.org');
  await page.getByLabel('Password').fill('pw');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/desk');
  await search().waitFor();

  ok('quick arrival and duty panels are visible',
    await page.getByRole('heading', { name: 'Quick arrival' }).isVisible()
      && await page.getByRole('heading', { name: 'On the floor' }).isVisible());
  ok('search is focused on laptop arrival',
    await search().evaluate((el) => el === document.activeElement));

  await page.keyboard.type('amina');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').waitFor();
  ok('Enter opens the check-in sheet for the selected match',
    /Amina Nakato/.test(await page.getByRole('dialog').innerText()));

  await page.keyboard.press('Enter');
  await page.getByText('Amina Nakato checked in').waitFor();
  ok('second Enter confirms with the usual role and one tag',
    mock.state.checkins.length === 1
      && mock.state.checkins[0].role_ids.join() === 'sd1-Registration'
      && mock.state.checkins[0].tags_taken === 1);
  ok('cursor returns to quick arrival',
    await search().evaluate((el) => el === document.activeElement));

  await page.keyboard.type('amina');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').waitFor();
  ok('same keyboard search opens sign-out for someone already in',
    /Sign out Amina Nakato/.test(await page.getByRole('dialog').innerText()));
  await page.keyboard.press('Enter');
  await page.getByText('Amina Nakato signed out').waitFor();
  ok('Enter signs the minister out with all tags back',
    mock.state.checkins[0].checked_out_at
      && mock.state.checkins[0].tags_returned === mock.state.checkins[0].tags_taken);

  await page.keyboard.type('brian');
  await page.keyboard.press('Escape');
  ok('Escape clears the search', (await search().inputValue()) === '');

  await page.screenshot({ path: `${SHOTS}/30-laptop-desk-keyboard.png` });
  ok('no uncaught page errors', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
