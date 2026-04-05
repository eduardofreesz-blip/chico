const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const EMAIL = 'eduardofreesz@gmail.com';
const FIRST_NAME = 'Eduardo';
const LAST_NAME = 'Freesz';
const PASSWORD = 'Edu1978d@';
const WORKFLOWS = ['chico-real-weather-v1', 'chico-real-internet-search-v1'];

async function setupOwner(page) {
  await page.goto('http://127.0.0.1:5678', { waitUntil: 'networkidle', timeout: 120000 });
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('First Name').fill(FIRST_NAME);
  await page.getByLabel('Last Name').fill(LAST_NAME);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(4000);
}

async function toggleWorkflow(page, workflowId) {
  await page.goto(`http://127.0.0.1:5678/workflow/${workflowId}`, { waitUntil: 'networkidle', timeout: 120000 });
  await page.waitForTimeout(4000);

  const publishButton = page.getByRole('button', { name: 'Publish' }).first();
  if (await publishButton.isVisible().catch(() => false)) {
    await publishButton.click();
    await page.waitForTimeout(4000);
  }

  const deactivateButton = page.getByTitle('Deactivate').first();
  if (await deactivateButton.isVisible().catch(() => false)) {
    await deactivateButton.click();
    await page.waitForTimeout(3000);
  }

  const activateButton = page.getByTitle('Activate').first();
  if (await activateButton.isVisible().catch(() => false)) {
    await activateButton.click();
    await page.waitForTimeout(4000);
  } else {
    const published = page.getByRole('button', { name: 'Published' }).first();
    if (await published.isVisible().catch(() => false)) {
      await published.click().catch(() => {});
      await page.waitForTimeout(2000);
    }
  }

  const body = await page.locator('body').innerText().catch(() => '');
  console.log(`WORKFLOW:${workflowId}`);
  console.log(body.slice(0, 4000));
}

(async () => {
  execFileSync('/bin/bash', ['-lc', 'cd /home/eduardo-freesz-costa/n8n-local && ./node_modules/.bin/n8n user-management:reset'], { stdio: 'inherit' });

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });

  await setupOwner(page);
  for (const workflowId of WORKFLOWS) {
    await toggleWorkflow(page, workflowId);
  }

  await page.screenshot({ path: '/home/eduardo-freesz-costa/playwright-local/toggled-n8n-webhooks.png', fullPage: true });
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
