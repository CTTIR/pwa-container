import fs from 'node:fs/promises';
import { test, expect, type Page, type APIRequestContext } from '@playwright/test';

const credentials = { username: 'browser-admin', password: 'synthetic administrator password' };
const adminHeaders = {
  Authorization: `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')}`,
  'X-Requested-With': 'pwa-container',
};
async function dataset(request: APIRequestContext, id: string) {
  const response = await request.get(`/admin/api/results/${id}/data`, { headers: adminHeaders });
  expect(response.ok()).toBeTruthy();
  return response.json();
}
async function answer(page: Page, id: string, value: string, code?: string) {
  await page.goto(`/s/${id}${code ? `#code=${code}` : ''}`);
  await page.getByRole('button', { name: code ? 'Check code and start' : 'Start survey', exact: true }).click();
  await page.getByRole('textbox', { name: 'Your comment', exact: true }).fill(value);
  await page.getByRole('button', { name: 'Review', exact: true }).click();
}

test('offline submission survives reload and reconnect stores exactly one response', async ({ page, context, request }) => {
  await answer(page, 'offline-feedback', 'Offline synthetic answer');
  await page.evaluate(async () => { await (navigator as unknown as { serviceWorker: { ready: Promise<unknown> } }).serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => !!(navigator as unknown as { serviceWorker: { controller: unknown } }).serviceWorker.controller)).toBe(true);
  expect((await dataset(request, 'offline-feedback')).rows).toHaveLength(0);
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Submit answers', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Saved but not sent yet' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Saved but not sent yet' })).toBeVisible();
  // A request may reach the server while its acknowledgement is lost. Reconnection
  // must converge to one stored answer in either case, never duplicate the outbox.
  await context.setOffline(false);
  await expect(page.getByRole('heading', { name: 'Feedback received' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Feedback received' })).toBeVisible();
  const data = await dataset(request, 'offline-feedback');
  expect(data.rows).toHaveLength(1);
  expect(JSON.stringify(data.rows)).toContain('Offline synthetic answer');
});

test('required answer and invalid photo errors preserve the draft', async ({ page }) => {
  await page.goto('/s/other-feedback');
  await page.getByRole('button', { name: 'Start survey', exact: true }).click();
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.getByText('Please answer this question.', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Your comment', exact: true }).fill('Preserved synthetic draft');
  await page.locator('input[type=file]').setInputFiles({ name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
  await expect(page.getByText('This image could not be read. Please choose a JPEG or PNG photo.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Your comment', exact: true })).toHaveValue('Preserved synthetic draft');
  expect(await page.locator('.photo-list img').count()).toBe(0);
});

test('single-use course codes, print slips and closed-group release work together', async ({ browser, request }) => {
  const response = await request.post('/admin/api/results/coded-feedback/courses', {
    headers: adminHeaders, data: { label: 'Synthetic course', eventDate: '2026-01-01', count: 6 },
  });
  expect(response.status()).toBe(201);
  const { codes } = await response.json() as { codes: string[] };
  for (let i = 0; i < 5; i++) {
    const participant = await browser.newContext();
    const page = await participant.newPage();
    await answer(page, 'coded-feedback', `Synthetic participant ${i}`, codes[i]);
    await page.getByRole('button', { name: 'Submit answers', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Feedback received' })).toBeVisible();
    await participant.close();
  }
  const participant = await browser.newContext();
  const used = await participant.newPage();
  // The code-check intentionally conceals whether a known code was used; submission refuses reuse.
  await answer(used, 'coded-feedback', 'Rejected duplicate answer', codes[0]);
  await used.getByRole('button', { name: 'Submit answers', exact: true }).click();
  await expect(used.getByText(/This code is unknown or has already been used/)).toBeVisible();
  await participant.close();
  expect((await dataset(request, 'coded-feedback')).rows).toHaveLength(5);

  const admin = await browser.newContext({ httpCredentials: credentials });
  const page = await admin.newPage();
  await page.goto('/admin/results/coded-feedback');
  await expect(page.getByText('Noch keine Ergebnisse freigegeben', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Codes anzeigen', exact: true }).click();
  await page.getByRole('button', { name: 'Codes drucken (6)', exact: true }).click();
  await expect(page.locator('.slip-qr')).toHaveCount(6);
  await expect(page.getByRole('button', { name: 'Drucken / PDF', exact: true })).toBeEnabled();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.print-page')).toHaveCount(1);
  await expect(page.locator('.print-page')).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
  await page.getByRole('radio', { name: 'Ein großer QR-Code pro Seite' }).check();
  await expect(page.locator('.print-page')).toHaveCount(6);
  await page.getByRole('button', { name: 'Schließen', exact: true }).click();
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Umfrage für diesen Kurs schließen', exact: true }).click();
  await expect(page.getByText('Schutz der Anonymität', { exact: true })).toBeVisible();
  const summary = await request.get('/admin/api/results/coded-feedback/summary', { headers: adminHeaders });
  expect(await summary.json()).toMatchObject({ released: true, responses: 5 });
  const closedContext = await browser.newContext();
  const closed = await closedContext.newPage();
  await closed.goto(`/s/coded-feedback#code=${codes[5]}`);
  await closed.getByRole('button', { name: 'Check code and start' }).click();
  await expect(closed.getByText('The survey for this course has ended.', { exact: true })).toBeVisible();
  await closedContext.close();
  await admin.close();
});

test('organiser can download own data but cannot read another survey', async ({ browser, page }) => {
  await answer(page, 'export-feedback', 'Exported synthetic answer');
  await page.getByRole('button', { name: 'Submit answers', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Feedback received' })).toBeVisible();
  const context = await browser.newContext({ httpCredentials: { username: 'browser-lead', password: 'synthetic organiser password' } });
  const adminPage = await context.newPage();
  await adminPage.goto('/admin/results/export-feedback');
  await adminPage.getByRole('button', { name: 'Datenbank öffnen', exact: true }).click();
  const downloadEvent = adminPage.waitForEvent('download');
  await adminPage.getByRole('link', { name: 'JSON', exact: true }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  const content = await fs.readFile((await download.path())!, 'utf8');
  expect(content).toContain('Exported synthetic answer');
  const denied = await context.request.get('/admin/api/results/coded-feedback/data');
  expect([401, 403]).toContain(denied.status());
  await context.close();
});

test('gated questionnaire hides questions until a known code unlocks submission', async ({ page, request }) => {
  await page.goto('/s/gated-feedback');
  await expect(page.getByRole('heading', { name: 'Access code', exact: true })).toBeVisible();
  await expect(page.getByText('Your comment', { exact: true })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Access code', exact: true }).fill('AAAA-AAAA');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText(/This code is unknown or has already been used/)).toBeVisible();
  expect((await dataset(request, 'gated-feedback')).rows).toHaveLength(0);
  const response = await request.post('/admin/api/results/gated-feedback/courses', {
    headers: adminHeaders, data: { label: 'Gated fixture course', eventDate: '2026-01-01', count: 1 },
  });
  expect(response.status()).toBe(201);
  const { codes } = await response.json() as { codes: string[] };
  await page.getByRole('textbox', { name: 'Access code', exact: true }).fill(codes[0]);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Start survey', exact: true }).click();
  await page.getByRole('textbox', { name: 'Your comment', exact: true }).fill('Unlocked synthetic answer');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Submit answers', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Feedback received' })).toBeVisible();
  expect((await dataset(request, 'gated-feedback')).rows).toHaveLength(1);
});

test('a consumed-code crash preserves the draft for a replacement code', async ({ page, request }, testInfo) => {
  const response = await request.post('/admin/api/results/crash-feedback/courses', {
    headers: adminHeaders, data: { label: 'Crash recovery fixture', eventDate: '2026-01-01', count: 2 },
  });
  expect(response.status()).toBe(201);
  const { codes } = await response.json() as { codes: string[] };
  const value = 'Draft retained after an interrupted synthetic submission';
  await answer(page, 'crash-feedback', value, codes[0]);
  // The test-only preload kills the server after the code commit. The fixture
  // restarts it once on the same disposable databases; production code is untouched.
  await page.getByRole('button', { name: 'Submit answers', exact: true }).click();
  const pending = page.getByRole('heading', { name: 'Saved but not sent yet' });
  const refused = page.getByText(/This code is unknown or has already been used|This code has already been used/);
  await expect.poll(async () => await pending.isVisible() || await refused.isVisible()).toBe(true);
  await expect.poll(async () => {
    try { return (await request.get('/healthz')).ok(); } catch { return false; }
  }).toBe(true);
  if (await pending.isVisible()) await page.getByRole('button', { name: 'Try again now', exact: true }).click();
  await expect(refused).toBeVisible();
  expect((await dataset(request, 'crash-feedback')).rows).toHaveLength(0);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Your comment', exact: true })).toHaveValue(value);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Your comment', exact: true })).toHaveValue(value);
  await page.screenshot({ path: testInfo.outputPath('recovered-draft.png'), fullPage: true });
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('textbox', { name: 'Access code', exact: true }).fill(codes[1]);
  await page.getByRole('button', { name: 'Submit answers', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Feedback received' })).toBeVisible();
  const stored = await dataset(request, 'crash-feedback');
  expect(stored.rows).toHaveLength(1);
  expect(JSON.stringify(stored.rows)).toContain(value);
  expect(JSON.stringify(stored.rows)).not.toContain(codes[0]);
  expect(JSON.stringify(stored.rows)).not.toContain(codes[1]);
  await page.screenshot({ path: testInfo.outputPath('replacement-confirmed.png'), fullPage: true });
});
