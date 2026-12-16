// Re-render the real indexed water mesh into a fixed, top-down height map.
// Only the view uniforms change. The waves and nearshore flow stay frozen.
// This detects camera-dependent resampling even when there are no pixel flashes.
import { chromium } from 'playwright-core';
import { writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 800 } });
  page.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text().slice(-600));
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/\/ocean\/scene.ts(?:\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      'this.pilot = new Pilot',
      'window.ocean=this; this.pilot = new Pilot',
    );
    await route.fulfill({ response, body });
  });
  await page.goto(
    'http://127.0.0.1:5187/?hour=9&beach=nai-harn&tide=1.3&height=0.7&period=9.2&wind=16&clouds=32',
  );
  await page.waitForFunction(
    () => window.ocean && document.querySelector('.ocean-view canvas')?.style.opacity === '1',
  );
  const records = await page.evaluate(async () => {
    const w = window.ocean;
    w.draw = () => {};
    const {
      Scene,
      PerspectiveCamera,
      ShaderMaterial,
      Mesh,
      WebGLRenderTarget,
      FloatType,
      DoubleSide,
      Vector2,
    } = await import('/node_modules/three/build/three.module.js');
    const r = w.renderer,
      u = w.u,
      N = 240;
    const source = w.water.material.vertexShader;
    const vertexShader =
      'uniform vec2 centre,extent;\n' +
      source.slice(0, source.lastIndexOf('gl_Position=')) +
      'gl_Position=vec4((vWorld.xz-centre)/extent,-vWorld.y*.02,1.);}';
    const uniforms = { ...u, centre: { value: new Vector2() }, extent: { value: new Vector2() } };
    const material = new ShaderMaterial({
      uniforms,
      vertexShader,
      side: DoubleSide,
      fragmentShader: 'varying vec3 vWorld,vNormal;void main(){gl_FragColor=vec4(vWorld.y,vNormal.xz,1.);}',
    });
    const rt = new WebGLRenderTarget(N, N, { type: FloatType });
    const view = new PerspectiveCamera(),
      scene = new Scene();
    const records = [];
    for (const [h, range, y] of [
      [0.7, 20, 7],
      [0.7, 64, 16],
      [1.9, 100, 24],
      [1.9, 190, 88],
      [18, 135, 40],
      [18, 405, 104],
    ]) {
      const t = w.train;
      t.reset({ ...w.desired, height: h, period: h > 5 ? 16 : 9.2 });
      w.syncTrain();
      const pos = -t.line - t.breaker;
      const scale = h > 5 ? 4 : 1;
      uniforms.centre.value.set(0, pos);
      uniforms.extent.value.set(22 * scale, 9 * scale);
      u.uTime.value = 1.9;
      u.uClock.value = -t.at(t.breaker);
      u.uShortPhase.value = 1;
      u.uChop.value = h > 5 ? 0 : 0.089;
      u.uFlowGain.value = 0;
      w.setQuality('ultra');
      const mesh = new Mesh(w.water.geometry, material);
      mesh.frustumCulled = false;
      scene.add(mesh);
      let prev = new Float32Array(N * N * 4),
        curr = new Float32Array(N * N * 4);
      const diffs = [],
        slopes = [];
      let holes = 0;
      for (let j = 0; j <= 32; j++) {
        const d = 0.33 * j;
        view.position.set(-5 + d, y + d * 0.2, pos + range + d * 0.7);
        u.uAnchor.value.set(view.position.x, view.position.z);
        r.setRenderTarget(rt);
        r.setClearColor(0, 0);
        r.render(scene, view);
        r.readRenderTargetPixels(rt, 0, 0, N, N, curr);
        if (j)
          for (let k = 0; k < curr.length; k += 4) {
            if (!curr[k + 3] || !prev[k + 3]) holes++;
            if (k % 28 === 0) {
              diffs.push(Math.abs(curr[k] - prev[k]));
              slopes.push(Math.hypot(curr[k + 1] - prev[k + 1], curr[k + 2] - prev[k + 2]));
            }
          }
        [prev, curr] = [curr, prev];
      }
      diffs.sort((a, b) => a - b);
      slopes.sort((a, b) => a - b);
      const pct = (a, p) => +a[Math.floor(a.length * p)].toFixed(5);
      records.push({
        h,
        range,
        y,
        holes,
        p95: pct(diffs, 0.95),
        p99: pct(diffs, 0.99),
        max: pct(diffs, 0.99999),
        slope99: pct(slopes, 0.99),
        gl: r.getContext().getError(),
      });
      scene.remove(mesh);
    }
    rt.dispose();
    material.dispose();
    return records;
  });
  console.table(records);
  if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(records, null, 2) + '\n');
  assert.equal(errors.length, 0, errors.join('\n'));
  assert.ok(records.every((v) => v.gl === 0 && v.holes === 0));
  assert.ok(
    records.every((v) => v.p99 < 0.01),
    'A frozen wave moved over 1 cm in the upper percentile',
  );
  assert.ok(
    records.every((v) => v.slope99 < 0.035),
    'Normals shifted during camera motion',
  );
} finally {
  await browser.close();
}
