import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:5174/';
fs.mkdirSync('test-results', { recursive: true });

const browser = await chromium.launch();

async function openMobile(initScript, arg) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  if (initScript) await context.addInitScript(initScript, arg);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(BASE_URL);
  await page.waitForTimeout(1400);
  return { context, page, errors };
}

async function drag(page, startX, startY, dx, dy, moves = 42) {
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  for (let i = 1; i <= moves; i++) {
    await page.mouse.move(startX + (dx * i) / moves, startY + (dy * i) / moves);
    await page.waitForTimeout(20);
  }
  await page.waitForTimeout(220);
  await page.mouse.up();
}

async function settle(page, timeoutMs = 2400) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await page.locator('#next').isVisible()) return 'revealed';
    if (await page.locator('#finish').isVisible()) {
      await page.locator('#finish').click();
      await page.waitForTimeout(250);
      continue;
    }
    const innerHint = await page.locator('#hint').evaluate((element) => {
      const hidden = element.classList.contains('is-hidden');
      return !hidden && (element.textContent || '').includes('ещё один слой');
    });
    if (innerHint) return 'inner';
    await page.waitForTimeout(120);
  }
  return 'unknown';
}

async function clearLayer(page) {
  const gestures = [
    [95, 200],
    [-95, 200],
    [90, -190],
    [-90, -190],
  ];
  for (let attempt = 0; attempt < 6; attempt++) {
    const [dx, dy] = gestures[attempt % gestures.length];
    await drag(page, 195, 430, dx, dy);
    const state = await settle(page);
    if (state !== 'unknown') return state;
  }
  throw new Error('Не удалось порвать обёртку за несколько попыток');
}

let failed = false;

try {
  {
    const { context, page, errors } = await openMobile();
    assert.equal(await page.locator('#count').textContent(), '0');
    assert.equal((await page.locator('#hint').textContent())?.includes('Потяни'), true);
    await page.screenshot({ path: 'test-results/smoke-01-start.png' });

    const state = await clearLayer(page);
    assert.equal(state, 'revealed');
    assert.equal(await page.locator('#count').textContent(), '1');
    await page.screenshot({ path: 'test-results/smoke-02-reveal.png' });

    await page.locator('#next').click();
    await page.waitForTimeout(1100);
    assert.equal(await page.locator('#count').textContent(), '1');
    assert.equal(await page.locator('#next').isVisible(), false);
    assert.equal((await page.locator('#hint').textContent())?.includes('Потяни'), true);

    await page.reload();
    await page.waitForTimeout(1200);
    assert.equal(await page.locator('#count').textContent(), '1');

    assert.deepEqual(errors, []);
    console.log('smoke: main flow ok');
    await context.close();
  }

  {
    const { context, page, errors } = await openMobile(() => {
      Math.random = () => 0.5;
      window.localStorage.setItem('unwrap-stress-count', '7');
    });
    assert.equal(await page.locator('#count').textContent(), '7');

    const outer = await clearLayer(page);
    assert.equal(outer, 'inner');
    assert.equal(await page.locator('#count').textContent(), '7');
    assert.equal(await page.locator('#next').isVisible(), false);
    await page.waitForTimeout(400);
    await page.screenshot({ path: 'test-results/smoke-03-inner-layer.png' });

    const inner = await clearLayer(page);
    assert.equal(inner, 'revealed');
    assert.equal(await page.locator('#count').textContent(), '8');
    await page.screenshot({ path: 'test-results/smoke-04-rare-reveal.png' });

    assert.deepEqual(errors, []);
    console.log('smoke: rare double layer ok');
    await context.close();
  }
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await browser.close();
}

if (failed) process.exitCode = 1;
