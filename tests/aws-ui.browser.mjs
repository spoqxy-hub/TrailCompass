// Optional browser verification (requires playwright + Chromium and a running production server):
//   LD_LIBRARY_PATH=... node tests/aws-ui.browser.mjs [chromium-path] [module-dir]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const executablePath = process.argv[2] || process.env.CHROMIUM_PATH;
const modPath = process.argv[3] || 'playwright';
const require = createRequire(process.cwd() + '/package.json');
const pw = require(modPath);

const b = await pw.chromium.launch({
  executablePath: executablePath || undefined,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
p.setDefaultTimeout(25000);
const s3Requests = [], pageErrors = [];
p.on('request', r => { if (r.url().includes('s3.amazonaws.com')) s3Requests.push(r.url()); });
p.on('pageerror', e => pageErrors.push(e.message));

try {
  const firstS3 = p.waitForResponse(r => r.url().includes('s3.amazonaws.com/elevation-tiles-prod') && r.status() === 200, { timeout: 45000 });
  await p.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await firstS3;
  await p.waitForTimeout(800);
  console.log('Initial S3 requests from browser:', s3Requests.length, s3Requests.slice(0, 2));
  assert.ok(s3Requests.length > 0, 'Browser should fetch elevation tiles from Amazon S3 directly');

  await p.getByRole('button', { name: /Avalanche risk/ }).first().click();
  await p.getByRole('dialog').waitFor();
  await p.waitForTimeout(1000);
  const riskText = await p.getByRole('dialog').innerText();
  assert.ok(riskText.includes('Amazon S3'), 'Risk panel should identify Amazon S3 elevation');
  console.log('PASS: risk panel uses Amazon S3 terrain:\n', riskText.slice(0, 520));
  await p.keyboard.press('Escape');

  await p.getByRole('button', { name: 'Settings', exact: true }).click();
  await p.getByText('AWS Cloud services', { exact: true }).click();
  await p.getByRole('heading', { name: 'AWS Cloud services' }).waitFor();
  await p.getByText(/AWS identity verified|Private AWS account: not connected/).first().waitFor();
  await p.waitForTimeout(600);
  await p.screenshot({ path: '/tmp/aws-panel.png' });
  const panelText = await p.getByRole('dialog').innerText();
  assert.ok(panelText.includes('Amazon S3 is connected right now'));

  await p.getByRole('button', { name: 'PutItem into DynamoDB', exact: true }).click();
  await p.getByText(/DynamoDB write · AWS returned an error|DynamoDB write · AWS response OK/).first().waitFor({ timeout: 30000 });
  const errText = await p.locator('.aws-result').first().innerText();
  console.log('Real AWS DynamoDB result:', errText.slice(0, 260));
  await p.keyboard.press('Escape');

  const before = s3Requests.length;
  await p.getByRole('button', { name: 'Offline maps', exact: true }).first().click();
  await p.getByRole('button', { name: /Download custom area/ }).click();
  await p.getByLabel('Latitude').fill('46.853');
  await p.getByLabel('Longitude').fill('-121.745');
  await p.getByPlaceholder('My area').fill('Mt Rainier S3 test');
  await p.getByRole('button', { name: 'Download and open', exact: true }).click();
  await p.getByText(/Return to trip/).first().waitFor({ timeout: 90000 });
  console.log('Browser-to-Amazon-S3 requests during custom download:', s3Requests.length - before);
  assert.ok(s3Requests.length - before >= 4, 'Custom map downloads should come straight from S3');
  assert.equal(pageErrors.length, 0, 'Uncaught page errors: ' + pageErrors.join(';'));
  console.log('ALL AWS BROWSER CHECKS PASSED');
} finally {
  await b.close();
}
