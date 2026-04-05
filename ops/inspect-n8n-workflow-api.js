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

  const ids = ['chico-real-weather-v1', 'chico-real-internet-search-v1'];
  for (const id of ids) {
    const data = await page.evaluate(async (workflowId) => {
      const response = await fetch(`/rest/workflows/${workflowId}`);
      const text = await response.text();
      return {
        workflowId,
        status: response.status,
        body: text,
      };
    }, id);
    console.log(JSON.stringify(data));
  }

  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
