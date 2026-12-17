import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { expect, test, type Page } from '@playwright/test';

const require = createRequire(import.meta.url);
const AXE_SOURCE = readFileSync(require.resolve('axe-core'), 'utf8');

/** Fails the test on any console error or CSP violation the page reports. */
function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

async function axeViolations(page: Page): Promise<string[]> {
  // Evaluated through the DevTools protocol, not as a <script>, so the CSP does not block it.
  await page.evaluate(AXE_SOURCE);
  return page.evaluate(async () => {
    const { violations } = await (
      window as unknown as { axe: { run: () => Promise<{ violations: { id: string }[] }> } }
    ).axe.run();
    return violations.map((v) => v.id);
  });
}

async function search(page: Page, city: string) {
  await page.getByRole('textbox', { name: 'Nome da cidade' }).fill(city);
  await page.getByRole('textbox', { name: 'Nome da cidade' }).press('Enter');
}

test.beforeEach(async ({ page }) => {
  // Vercel Analytics and Speed Insights only exist on Vercel.
  await page.route('**/_vercel/**', (route) => route.fulfill({ status: 204, body: '' }));
});

test('searches a city and shows its weather', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/');

  await search(page, 'Rio');

  await expect(page.getByText('Rio de Janeiro, Rio de Janeiro, BR', { exact: true })).toBeVisible();
  await expect(page.getByText(/^-?\d+°C$/).first()).toBeVisible();
  await expect(page.getByText('Céu limpo', { exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Rio de Janeiro, Rio de Janeiro, BR:');
  expect(await axeViolations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('lets the user choose between places with the same name', async ({ page }) => {
  await page.goto('/');

  await search(page, 'a');

  await expect(page.getByRole('status')).toHaveText(
    'Encontramos 3 lugares com esse nome. Escolha um:',
  );
  const options = page.getByRole('list', { name: 'Lugares encontrados' }).getByRole('button');
  await expect(options).toHaveCount(3);
  expect(await axeViolations(page)).toEqual([]);

  await page.getByRole('button', { name: 'São Paulo, São Paulo, BR' }).click();

  // The chosen button is gone: focus moves to the result's heading, not to <body>.
  await expect(page.getByRole('heading', { name: 'São Paulo, São Paulo, BR' })).toBeFocused();
  await expect(options).toHaveCount(0);
});

test('tells the user when no city matches', async ({ page }) => {
  await page.goto('/');

  await search(page, 'Atlantis');

  await expect(page.getByRole('status')).toHaveText('Nenhuma cidade encontrada com esse nome.');
});

test('does not ask for the location until the button is pressed', async ({ page, context }) => {
  await context.setGeolocation({ latitude: -8.05, longitude: -34.88 });
  await page.goto('/');

  await expect(page.getByRole('button', { name: 'Usar minha localização' })).toBeVisible();
  await expect(page.getByText('Localização atual', { exact: true })).toHaveCount(0);

  await context.grantPermissions(['geolocation']);
  await page.getByRole('button', { name: 'Usar minha localização' }).click();

  await expect(page.getByText('Localização atual', { exact: true })).toBeVisible();
});

test('loads the local weather on its own when permission was already granted', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -8.05, longitude: -34.88 });

  await page.goto('/');

  await expect(page.getByText('Localização atual', { exact: true })).toBeVisible();
});

test('sends the security headers and runs under the CSP without violations', async ({ page }) => {
  const problems = watchConsole(page);

  const response = await page.goto('/');

  const csp = response?.headers()['content-security-policy'] ?? '';
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(response?.headers()['permissions-policy']).toContain('geolocation=(self)');
  await expect(page.getByRole('search')).toBeVisible();
  expect(problems).toEqual([]);
});

test('names /api/csp-report for CSP violations, and the endpoint accepts a report', async ({
  page,
}) => {
  const response = await page.goto('/');

  expect(response?.headers()['content-security-policy']).toContain('report-to csp-endpoint');
  expect(response?.headers()['reporting-endpoints']).toBe('csp-endpoint="/api/csp-report"');

  const report = await page.request.post('/api/csp-report', {
    headers: { 'content-type': 'application/reports+json' },
    data: [
      {
        type: 'csp-violation',
        body: {
          documentURL: 'http://localhost:4173/',
          blockedURL: 'inline',
          effectiveDirective: 'script-src-elem',
        },
      },
    ],
  });
  expect(report.status()).toBe(204);
});

test('reports browser errors to /api/client-error', async ({ page, browserName }) => {
  if (browserName === 'webkit') {
    // Playwright's WebKit doesn't expose the body of a sendBeacon request (postData() is null),
    // though the beacon does arrive. Without sendBeacon the page sends the same report with fetch.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'sendBeacon', { value: undefined });
    });
  }
  await page.goto('/');
  const report = page.waitForRequest('**/api/client-error');

  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error('e2e uncaught error');
    });
  });

  const request = await report;
  expect(request.method()).toBe('POST');
  expect(request.postDataJSON()).toMatchObject({
    source: 'error',
    message: 'Error: e2e uncaught error',
    url: '/',
  });
});
