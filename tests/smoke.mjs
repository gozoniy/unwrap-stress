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

async function drag(page, startX, startY, dx, dy, moves = 32) {
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  for (let i = 1; i <= moves; i++) {
    await page.mouse.move(startX + (dx * i) / moves, startY + (dy * i) / moves);
    await page.waitForTimeout(18);
  }
  await page.waitForTimeout(140);
  await page.mouse.up();
}

async function hintText(page) {
  return page.locator('#hint').evaluate((element) => {
    if (element.classList.contains('is-hidden')) return '';
    return (element.textContent || '').trim();
  });
}

async function settle(page, timeoutMs = 1900) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await page.locator('#next').isVisible()) return 'revealed';
    if (await page.locator('#finish').isVisible()) {
      await page.locator('#finish').click();
      await page.waitForTimeout(350);
      continue;
    }
    const hint = await hintText(page);
    if (hint.includes('ещё один слой')) return 'inner';
    if (hint.includes('стенку')) return 'wall';
    await page.waitForTimeout(100);
  }
  return 'unknown';
}

async function clearFilm(page) {
  const gestures = [
    [195, 360, 80, 20],
    [145, 335, -70, 25],
    [245, 375, 15, -55],
    [195, 315, -20, 55],
    [195, 400, 70, -25],
    [145, 365, -65, -25],
    [245, 340, 65, 45],
    [160, 380, 60, -40],
    [230, 350, -60, 40],
    [190, 350, 70, 30],
    [200, 390, -70, -30],
    [170, 370, 75, -30],
    [225, 370, -75, 30],
    [195, 335, 50, 50],
  ];
  for (const [x, y, dx, dy] of gestures) {
    await drag(page, x, y, dx, dy);
    const state = await settle(page, 1000);
    if (state !== 'unknown') return state;
  }
  throw new Error('Не удалось очистить плёнку');
}

async function openWall(page) {
  await drag(page, 195, 365, 105, 15, 18);
  await page.waitForSelector('#next', { state: 'visible', timeout: 2600 });
}

let failed = false;

try {
  {
    const { context, page, errors } = await openMobile();
    assert.equal(await page.locator('#count').textContent(), '0');
    assert.equal((await hintText(page)).includes('Потяни'), true);
    await page.locator('.debug summary').click();
    assert.equal(await page.locator('#strength').isVisible(), true);
    assert.equal(await page.locator('#strength-value').textContent(), '2.00');
    await page.locator('#strength').evaluate((element) => {
      element.value = '2.5';
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal(await page.locator('#strength-value').textContent(), '2.50');
    await page.locator('#strength').evaluate((element) => {
      element.value = '1';
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.locator('.debug summary').click();
    await page.screenshot({ path: 'test-results/smoke-01-start.png' });

    const filmState = await clearFilm(page);
    assert.equal(filmState, 'wall');
    assert.equal(await page.locator('#count').textContent(), '0');
    await page.waitForTimeout(250);
    await page.screenshot({ path: 'test-results/smoke-02-wall.png' });

    await drag(page, 195, 365, 8, 4, 8);
    await page.waitForTimeout(350);
    assert.equal(await page.locator('#next').isVisible(), false);
    assert.equal(await page.locator('#count').textContent(), '0');
    assert.equal((await hintText(page)).includes('стенку'), true);

    await openWall(page);
    assert.equal(await page.locator('#count').textContent(), '1');
    await page.screenshot({ path: 'test-results/smoke-03-reveal.png' });

    await page.waitForTimeout(300);
    await page.locator('#next').click();
    await page.waitForTimeout(1100);
    assert.equal(await page.locator('#count').textContent(), '1');
    assert.equal(await page.locator('#next').isVisible(), false);
    assert.equal((await hintText(page)).includes('Потяни'), true);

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

    const outer = await clearFilm(page);
    assert.equal(outer, 'inner');
    assert.equal(await page.locator('#count').textContent(), '7');
    assert.equal(await page.locator('#next').isVisible(), false);
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'test-results/smoke-04-inner-layer.png' });

    const inner = await clearFilm(page);
    assert.equal(inner, 'wall');
    assert.equal(await page.locator('#count').textContent(), '7');
    await page.waitForTimeout(250);
    await page.screenshot({ path: 'test-results/smoke-05-wall-rare.png' });

    await openWall(page);
    assert.equal(await page.locator('#count').textContent(), '8');
    await page.screenshot({ path: 'test-results/smoke-06-rare-reveal.png' });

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
