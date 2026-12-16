/** Browser checks with synthetic GPS responses. No access to real location. */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const dir = process.argv[2] ?? '.playwright/scene';
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const report = { quality: [], emptyBeach: [], flightLayouts: [], geolocation: [], errors: [] };
try {
  const page = await browser.newPage({
    locale: 'ru-RU',
    timezoneId: 'Asia/Bangkok',
    viewport: { width: 1556, height: 1005 },
    deviceScaleFactor: 2,
  });
  page.setDefaultTimeout(18000);
  page.on('console', (e) => {
    if (e.type() === 'error') report.errors.push(e.text().slice(-800));
  });
  page.on('pageerror', (e) => report.errors.push(e.message));
  await page.route(/\/ocean\/scene.ts(?:\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      'this.pilot = new Pilot',
      'window.ocean=this; this.pilot = new Pilot',
    );
    await route.fulfill({ response, body });
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (done, fail) =>
          window.syntheticError
            ? fail({ code: window.syntheticError })
            : done({ coords: { latitude: 7.8186, longitude: 98.2981 } }),
      },
    });
  });
  await page.goto(
    'http://127.0.0.1:5187/?beach=nai-harn&tide=1.3&period=9.2&hour=9&height=0.7&wind=16&view=fly',
  );
  await page.waitForFunction(
    () => window.ocean && document.querySelector('.ocean-view canvas')?.style.opacity === '1',
  );
  await page.waitForTimeout(1500);
  await page.locator('.reading').waitFor();
  await page.locator('.time-dock').waitFor();
  for (const [width, height] of [[320,568], [390,844], [568,320], [640,360], [667,375], [780,1024], [1024,768], [1556,1005]]) {
    await page.setViewportSize({width,height});
    const overlaps = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const issues = [];
      for (const panel of ['.reading', '.time-dock', '.camera-hud']) {
        const a = rect(panel);
        if (!a.width || !a.height || a.left < 0 || a.right > innerWidth || a.top < 0 || a.bottom > innerHeight)
          issues.push(panel);
        for (const control of ['.joystick', '.lift', '.fly-readout', '.camera-hud']) {
          if (control === panel) continue;
          const b = rect(control);
          if (b.width && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
            issues.push([panel,control]);
        }
      }
      return issues;
    });
    report.flightLayouts.push({width,height,overlaps});
    assert.deepEqual(overlaps, [], 'Flight controls at '+width+'×'+height);
  }
  const press = (name) => page.getByRole('button', { name, exact: true }).click();
  await press('Другие действия');
  for (const [name, dpr] of [
    ['Высокий', 1.75],
    ['Ультра', 2],
    ['Высокий', 1.75],
    ['Ультра', 2],
    ['Авто', null],
  ]) {
    await press(name);
    await page.waitForTimeout(1400);
    const item = await page.evaluate(() => {
      const o = window.ocean;
      return {
        w: o.renderer.domElement.width,
        h: o.renderer.domElement.height,
        tier: o.quality,
        quads: o.water.geometry.index.count / 6,
        dpr: o.governor.getEffectiveDpr(),
      };
    });
    report.quality.push(item);
    if (dpr) assert.equal(item.w, Math.floor(1556 * dpr));
    if (report.quality.length <= 2)
      await page.screenshot({ path: dir + '/' + item.tier + '.jpg', quality: 94 });
  }
  assert.ok(report.quality[1].quads > report.quality[0].quads);
  await press('Другие действия');
  await press('Ракурсы');
  for (const height of [0.7, 1, 1.01, 1.6, 1, 0.95, 3.8, 0.7]) {
    await page.evaluate((h) => {
      const o = window.ocean;
      if (!o.forceForecast) {
        o.forceForecast = o.forecastChanged.bind(o);
        o.forecastChanged = () => {};
      }
      o.forceForecast({ ...o.forecast, p50M: h });
    }, height);
    await page.waitForFunction((h) => Math.abs(window.ocean.train.sourceHeight - h) < 1e-5, height);
    await page.waitForTimeout(245);
    const models = await page.evaluate(()=>performance.getEntriesByType('resource')
      .filter(e=>/swim-|man-in-shorts|woman-in-/.test(e.name)).length);
    const follow = await page.getByRole('button',{name:'За сёрфером'}).isVisible();
    report.emptyBeach.push({height,models,follow});
    assert.equal(models,0);
    assert.equal(follow,false);
  }
  await press('Ракурсы');
  await press('Другие действия');
  for (const [code, part] of [
    [2, 'Устройство'],
    [3, '12 секунд'],
    [1, 'закрыт'],
    [0, 'Ката ·'],
  ]) {
    await page.evaluate((code) => (window.syntheticError = code), code);
    await press('Найти ближайший пляж');
    await page.locator('.extra').getByText(part).waitFor();
    report.geolocation.push(code);
  }
  await page.evaluate(() => (window.syntheticError = 1));
  await press('Найти ближайший пляж');
  await press('Указать точку на карте');
  await press('Искать от центра карты');
  await page.getByRole('dialog', { name: 'Выбор пляжа' }).waitFor();
  const drawer = await page.getByRole('dialog').innerText();
  assert.match(drawer, /Най Харн/);
  assert.match(drawer, /км|\d+ м\b/u);
  report.geolocation.push('manual');
  assert.deepEqual(report.errors, []);
} finally {
  console.log(JSON.stringify(report));
  await writeFile(dir + '/scene.json', JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
