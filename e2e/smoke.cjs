// End-to-end smoke test in a phone-sized browser against the in-memory Supabase stand-in.
// Usage: node e2e/smoke.cjs <base-url> <screenshot-dir>
const { chromium } = require('playwright');
const { createMock, ORIGIN } = require('./mock-supabase.cjs');

const BASE = process.argv[2] || 'http://localhost:3100';
const SHOTS = process.argv[3] || '.';
let failed = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : '  ' + extra}`); if (!cond) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const mock = createMock({ role: 'desk' });
  await context.route(`${ORIGIN}/**`, mock.handle);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  const shot = (n) => page.screenshot({ path: `${SHOTS}/${n}.png` });
  const text = () => page.locator('body').innerText();

  // 1. Login
  await page.goto(BASE + '/');
  await page.getByLabel('Email').fill('desk@example.org');
  await page.getByLabel('Password').fill('pw');
  await shot('01-login');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/desk');
  await page.getByText('Roster').first().waitFor({ state: 'detached' }).catch(() => {});
  await page.getByPlaceholder('Find a minister to check in…').waitFor();
  ok('desk role lands on /desk', page.url().endsWith('/desk'));
  ok('service header and counters shown', /Sunday/.test(await text()) && /2026-12-20/.test(await text()) && /On the floor/.test(await text()));
  ok('status bar says online and saved', /Online · all saved/.test(await text()));
  await shot('02-desk');

  // 2. Check in Amina (usual role pre-selected) with the default 1 tag
  await page.getByPlaceholder('Find a minister to check in…').fill('ami');
  await page.getByRole('button', { name: /Amina Nakato/ }).click();
  const regBtn = page.getByRole('button', { name: /Registration/ }).first();
  ok('usual role is pre-selected', (await regBtn.getAttribute('aria-pressed')) === 'true');
  await shot('03-checkin-sheet');
  await page.getByRole('button', { name: 'Check in', exact: true }).click();
  await page.getByText('Amina Nakato checked in').waitFor();
  ok('toast confirms check-in', true);
  await page.waitForFunction(() => /Online · all saved/.test(document.body.innerText));
  ok('server received exactly one check-in', mock.state.checkins.length === 1 && mock.state.checkins[0].tags_taken === 1);

  // The laptop layout keeps arrival and sign-out workflows visible side by side.
  await page.setViewportSize({ width: 1366, height: 900 });
  ok('laptop shows prototype-style duty and quick-arrival panels together',
    await page.getByRole('heading', { name: 'On the floor' }).isVisible()
      && await page.getByRole('heading', { name: 'Quick arrival' }).isVisible()
      && await page.getByRole('link', { name: 'Desk overview' }).isVisible());
  await shot('02-desk-desktop');
  const checkoutAmina = page.getByRole('button', { name: 'Check out Amina Nakato' });
  ok('laptop exposes a labeled check-out action', await checkoutAmina.isVisible());
  await checkoutAmina.click();
  ok('check-out action opens the sign-out form', await page.getByRole('dialog', { name: 'Sign out Amina Nakato' }).isVisible());
  await page.getByRole('button', { name: 'Close' }).click();
  await page.setViewportSize({ width: 390, height: 844 });

  // 3. Check-in needs at least one role
  await page.getByPlaceholder('Find a minister to check in…').fill('bri');
  await page.getByRole('button', { name: /Brian Okello/ }).click();
  const disabled = await page.getByRole('button', { name: 'Pick at least one role' }).isDisabled();
  ok('cannot check in without a role', disabled);
  await page.getByRole('button', { name: /Welfare/ }).nth(1).click(); // Lieutenants > Welfare
  // bump tags to 2
  await page.getByRole('button', { name: 'More tags' }).click();
  await page.getByRole('button', { name: 'Check in', exact: true }).click();
  await page.getByText('Brian Okello checked in').waitFor();
  await page.waitForFunction(() => /Online · all saved/.test(document.body.innerText));
  ok('two visits, 3 tags out on server', mock.state.checkins.length === 2 && mock.state.checkins.reduce((n, c) => n + c.tags_taken, 0) === 3);

  // 4. Already-in people are not offered again
  await page.getByPlaceholder('Find a minister to check in…').fill('amina');
  const arrivalAmina = page.locator('#arrival-row-m1');
  ok('already checked-in minister is offered for check-out, not check-in',
    await arrivalAmina.waitFor({ timeout: 5000 }).then(async () => /Check out/.test(await arrivalAmina.innerText())).catch(() => false));
  await page.getByPlaceholder('Find a minister to check in…').fill('');

  // The app stores its own pages after the first visit; wait for that like a person would before losing signal.
  await page.waitForFunction(async () => {
    const c = await caches.open('checkpoint-v1');
    return !!(await c.match('/desk')) && !!(await c.match('/'));
  }, null, { timeout: 20000 });
  ok('app pages are stored for offline use', true);

  // 5. Lose the connection. Check in two people, then reload the page while offline.
  mock.state.down = true;
  await context.setOffline(true);
  await page.getByPlaceholder('Find a minister to check in…').fill('cha');
  await page.getByRole('button', { name: /Charity Namuli/ }).click();
  await page.getByRole('button', { name: /Teacher/ }).first().click();
  await page.getByRole('button', { name: 'Check in', exact: true }).click();
  await page.getByText('Charity Namuli checked in').waitFor();
  await page.getByPlaceholder('Find a minister to check in…').fill('dav');
  await page.getByRole('button', { name: /David Ssebunya/ }).click();
  await page.getByRole('button', { name: /Registration/ }).nth(2).click();
  await page.getByRole('button', { name: 'Check in', exact: true }).click();
  await page.getByText('David Ssebunya checked in').waitFor();
  await page.waitForFunction(() => /Offline/.test(document.body.innerText), null, { timeout: 15000 });
  const offText = await text();
  ok('offline banner shows changes saved on the phone', /Offline · 2 changes saved on this phone/.test(offText), offText.slice(0, 300));
  ok('server has NOT received them yet', mock.state.checkins.length === 2);
  await shot('04-offline');

  // sign Amina out while offline (2 of her 1 tags... returns all)
  ok('offline check-ins already appear in the duty list marked Sending', /Charity Namuli/.test(await text()) && /Sending/.test(await text()));
  await shot('05-in-now-offline');

  // 6. Reload the page with no connection: app must open from cache and keep the queue
  await page.evaluate(() => navigator.serviceWorker && navigator.serviceWorker.ready);
  const reloaded = await page.reload({ waitUntil: 'domcontentloaded' }).then(() => true).catch(() => false);
  ok('page reloads while offline (service worker)', reloaded);
  await page.getByPlaceholder('Find a minister to check in…').waitFor({ timeout: 15000 });
  const afterReload = await text();
  ok('unsent check-ins survive the reload', /Charity Namuli/.test(afterReload) && /David Ssebunya/.test(afterReload), afterReload.slice(0, 400));
  await shot('06-after-offline-reload');

  // 7. Connection returns: everything is delivered once
  mock.state.down = false;
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Sync now' }).click();
  await page.waitForFunction(() => /Online · all saved/.test(document.body.innerText), null, { timeout: 20000 });
  ok('all four visits reach the server, none duplicated', mock.state.checkins.length === 4 && new Set(mock.state.checkins.map((c) => c.minister_id)).size === 4);
  const inCalls = mock.state.log.filter((l) => l[0] === 'check_in').map((l) => l[1]);
  ok('each check-in was sent once', new Set(inCalls).size === inCalls.length, JSON.stringify(inCalls));

  // 7b. Another device checks the same person in under a different id; our sign-out must still land.
  mock.state.checkins.push({ id: 'other-device', service_id: 's1', minister_id: 'm5', checked_in_at: new Date().toISOString(), checked_out_at: null, tags_taken: 1, tags_returned: 0, role_ids: ['sd1-Welfare'] });
  await page.getByRole('button', { name: 'Sync now' }).click();
  await page.getByText('Esther Achieng').first().waitFor();

  // 8. Sign out Brian with only 1 of 2 tags back
  await page.getByPlaceholder('Find someone on duty…').fill('brian');
  await page.getByRole('button', { name: /Brian Okello/ }).click();
  await page.getByRole('button', { name: 'Fewer tags returned' }).click();
  ok('warns when a tag is not returned', /1 tag not returned/.test(await text()));
  await shot('07-checkout-sheet');
  await page.getByRole('button', { name: /Sign out, 1 not back/ }).click();
  await page.getByText(/Brian Okello signed out · 1 tag not returned/).waitFor();
  await page.waitForFunction(() => /Online · all saved/.test(document.body.innerText));
  const brian = mock.state.checkins.find((c) => c.minister_id === 'm2');
  ok('server recorded 1 of 2 tags returned', brian.checked_out_at && brian.tags_returned === 1);

  // 9. Tag count: 100 start - (1 + 2-1 + 1 + 1 + 1 for Esther) = expected shown on screen
  const expectedOnScreen = Number((await page.locator('#expected-tags').innerText()).trim());
  const serverExpected = 100 - mock.state.checkins.reduce((n, c) => n + c.tags_taken - c.tags_returned, 0);
  ok('expected-at-desk on screen equals the server arithmetic', expectedOnScreen === serverExpected, `${expectedOnScreen} vs ${serverExpected}`);
  await page.locator('#counted').fill(String(expectedOnScreen - 20));
  await page.getByRole('button', { name: 'Record count' }).click();
  await page.getByText(/missing/).waitFor();
  ok('a count far below expected is flagged', /20 tags missing/.test(await text()) && /follow up/.test(await text()));
  await shot('08-tag-count');

  // 10. The queue is empty and nothing threw
  ok('no uncaught page errors', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
