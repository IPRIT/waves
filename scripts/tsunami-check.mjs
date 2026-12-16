/** Exercise the actual preset and reset flow on the local dev server.
 * Freeze only the sea clock for matched camera views at known phases. */
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const out=process.argv[2]??'.playwright/tsunami';
await mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:'chromium',headless:true,
  args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
const errors=[];
try {
  for(const mobile of [false,true]){
    const label=mobile?'mobile':'desktop';
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1400,height:850},
      isMobile:mobile,hasTouch:mobile,deviceScaleFactor:mobile?2:1,locale:'ru-RU',timezoneId:'Asia/Bangkok'});
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',e=>{if(e.type()==='error'&&/shader|WebGL|GL_INVALID|GLSL/i.test(e.text()))errors.push(e.text().slice(-800))});
    await page.route('https://**',r=>r.request().url().includes('open-meteo')?
      r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:'[]'}):r.abort());
    await page.route(/\/ocean\/scene.ts(?:\?.*)?$/,async route=>{
      const response=await route.fetch();
      const body=(await response.text()).replace('this.pilot = new Pilot','window.ocean=this; this.pilot = new Pilot');
      await route.fulfill({response,body});
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    const shot=async n=>page.screenshot({path:join(out,label+'-'+n+'.jpg'),quality:96});
    await page.goto('http://127.0.0.1:5187/?beach=nai-harn&hour=9');
    await page.waitForFunction(()=>window.ocean&&document.querySelector('.ocean-view canvas')?.style.opacity==='1');
    assert.equal(await page.evaluate(()=>!!window.ocean.flood),false);
    await button('Настройки симуляции').click();
    await button('Цунами 15 м').click();
    await button('Закрыть настройки симуляции').click();
    await page.waitForFunction(()=>window.ocean.train.tsunami&&window.ocean.train.height>14.98&&window.ocean.camera.position.y>130);
    await page.waitForTimeout(470);
    const res=await page.evaluate(()=>{
      const w=window.ocean;
      const gl=w.renderer.getContext();
      return {id:w.beach.id,y:w.camera.position.y,wind:w.forecast.raw.windSpeedKmh,period:w.train.period,
        gain:w.u.uTsunami.value,gl:gl.getError(),width:gl.drawingBufferWidth};
    });
    console.log(label,res);
    assert.equal(res.gl,0);
    assert.equal(res.gain,1);
    assert.equal(res.wind,68);
    assert.match(await page.locator('.swim').innerText(),/Симуляция цунами/);
    assert.ok(Math.abs(res.period-22)<.03);
    await shot('selected');
    await page.keyboard.press('h');
    await page.evaluate(async()=>{
      const {residualPhase}=await import('/src/visuals/ocean/waveTrain.ts');
      const w=window.ocean;
      window.realTick=w.clock.tick;
      w.clock.tick=()=>{
        w.clock.radians=(window.phase-.048)*2*Math.PI-residualPhase(w.clock.seconds);
        return 0;
      };
      window.phase=.02;
    });
    for(const [key,phase] of [['0-start',.75],['1-dry',.89],['1b-return',.974],['2-front',.246],['3-peak',.52],['4-drain',.747]]){
      await page.evaluate(p=>{window.phase=p;},phase);
      await page.waitForTimeout(480);
      const head=await page.evaluate(()=>window.ocean.u.uSurgeHead.value);
      assert.ok(key==='3-peak'?head>14:key==='2-front'?head>6&&head<9:head<.15);
      await shot(key);
    }
    await page.evaluate(()=>{window.ocean.clock.tick=window.realTick;});
    await page.keyboard.press('h');
    await button('Настройки симуляции').click();
    await button('Низкая вода').click();
    await button('Закрыть настройки симуляции').click();
    await page.waitForTimeout(450);
    assert.equal(await page.evaluate(()=>window.ocean.train.tsunami),true);
    await button('Берег').click();
    await page.waitForTimeout(1200);await shot('shore');
    await button('Разрез').click();
    await page.waitForTimeout(1200);await shot('section');
    await button('Настройки симуляции').click();
    await button('Шторм 4,5 м').click();
    await page.waitForFunction(()=>!window.ocean.train.tsunami&&!window.ocean.flood&&window.ocean.u.uSurgeHead.value===0);
    await button('Сбросить к текущему состоянию').click();
    await page.waitForFunction(()=>!document.querySelector('.simulation-status')&&!window.ocean.train.tsunami
      &&window.ocean.train.height<4&&window.ocean.u.uTsunami.value===0);
    assert.equal(await page.evaluate(()=>window.ocean.renderer.getContext().getError()),0);
    await page.close();
  }
  assert.deepEqual(errors,[]);
  console.log('Preset, fill, drain, tide, shore, cross-section, storm and reset passed.');
}finally{await browser.close()}
