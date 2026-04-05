const { chromium } = require('playwright');

const EMAIL = 'eduardofreesz@gmail.com';
const FIRST_NAME = 'Eduardo';
const LAST_NAME = 'Freesz';
const PASSWORD = 'Edu1978d@';

async function ensureSession(page) {
  await page.goto('http://127.0.0.1:5678', { waitUntil: 'networkidle', timeout: 120000 });

  const setupVisible = await page.getByText('Set up owner account').isVisible().catch(() => false);
  if (setupVisible) {
    await page.getByLabel('Email').fill(EMAIL);
    await page.getByLabel('First Name').fill(FIRST_NAME);
    await page.getByLabel('Last Name').fill(LAST_NAME);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Next' }).click();
    await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(3000);
    return;
  }

  const emailInput = page.locator('input[type="email"], input[name="email"]').first();
  if (await emailInput.isVisible().catch(() => false)) {
    await emailInput.fill(EMAIL);
    await page.locator('input[type="password"], input[name="password"]').first().fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(3000);
  }
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });

  await ensureSession(page);
  await page.goto('http://127.0.0.1:5678/home/workflows', { waitUntil: 'networkidle', timeout: 120000 });
  await page.waitForTimeout(3000);

  await page.getByText('Chico Real Weather', { exact: true }).first().click();
  await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(3000);

  const buttons = await page.getByRole('button').evaluateAll((nodes) =>
    nodes.map((node) => ({
      text: (node.textContent || '').replace(/\s+/g, ' ').trim(),
      aria: node.getAttribute('aria-label') || '',
      title: node.getAttribute('title') || '',
    })),
  );

  const links = await page.locator('a').evaluateAll((nodes) =>
    nodes.map((node) => ({
      text: (node.textContent || '').replace(/\s+/g, ' ').trim(),
      href: node.getAttribute('href') || '',
    })),
  );

  console.log('URL', page.url());
  console.log('BUTTONS_START');
  console.log(JSON.stringify(buttons, null, 2));
  console.log('BUTTONS_END');
  console.log('LINKS_START');
  console.log(JSON.stringify(links.filter((item) => item.text || item.href), null, 2));
  console.log('LINKS_END');
  const body = await page.locator('body').innerText().catch(() => '');
  console.log('BODY_START');
  console.log(body.slice(0, 5000));
  console.log('BODY_END');
  await page.screenshot({ path: '/home/eduardo-freesz-costa/playwright-local/inspect-weather-ui.png', fullPage: true });
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
