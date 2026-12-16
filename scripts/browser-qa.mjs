/** End-to-end checks against a running Vite preview. Each run has an isolated
 * browser context. Does not send a report, use real GPS or touch a user profile. */
import { chromium } from 'playwright-core';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';

const {values:flags}=parseArgs({options:{
  url:{type:'string',default:'http://127.0.0.1:4187/'},out:{type:'string',default:'.playwright'},
  device:{type:'string',default:'both'},quick:{type:'boolean'},motion:{type:'boolean'},
  'no-live':{type:'boolean'},extra:{type:'boolean'},
}});
const browser=await chromium.launch({channel:'chromium',headless:true,
  args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
const results=[];
const qc=async mobile=>{
  const label=mobile?'mobile':'desktop';
  const width=mobile?390:1440,height=mobile?844:900;
  const dir=join(flags.out,label);
  await mkdir(dir,{recursive:true});
  const context=await browser.newContext({locale:'ru-RU',timezoneId:'Asia/Bangkok',
    viewport:{width,height},deviceScaleFactor:mobile?2:1,isMobile:mobile,hasTouch:mobile});
  const page=await context.newPage();
  const report={label,width,height,errors:[],warnings:[],failed:[],cancelled:0,httpErrors:[],
    samples:[],checks:[],requests:{},continuous:[]};
  const attach=(name,value)=>{report.checks.push(name);console.log(label,name,value??'');};
  const pause=ms=>page.waitForTimeout(ms);
  const shot=async(name)=>{
    const metrics=await page.evaluate(()=>{
      const view=document.documentElement;
      const outside=Array.from(document.querySelectorAll('.topline button,.camera-hud button,.time-dock .details-toggle,.report-panel .primary,.map-actions button')).filter(b=>{
        const r=b.getBoundingClientRect();
        if(!r.width||b.closest('[inert]'))return false;
        return r.left<-.5||r.right>innerWidth+.5||r.bottom>innerHeight+1||r.top<0;
      });
      return {scroll:view.scrollWidth,inner:innerWidth,bad:outside.map(e=>e.getAttribute('aria-label')||e.textContent)};
    });
    const jpeg=await page.screenshot({path:join(dir,name+'.jpg'),quality:94,scale:'css'});
    if(name.startsWith('wave-')){
      const motion=await page.evaluate(async data=>{
        const blob=await (await fetch('data:image/jpeg;base64,'+data)).blob();
        const img=await createImageBitmap(blob);
        const c=document.createElement('canvas');c.width=192;c.height=76;
        const g=c.getContext('2d');
        g.drawImage(img,img.width*.31,img.height*.32,img.width*.51,img.height*.21,0,0,c.width,c.height);
        const now=g.getImageData(0,0,c.width,c.height).data;
        const old=window.previousWaveFrame;
        window.previousWaveFrame=now;
        img.close();
        if(!old)return null;
        let delta=0,changed=0;
        for(let i=0;i<now.length;i+=4){
          const d=(Math.abs(now[i]-old[i])+Math.abs(now[i+1]-old[i+1])+Math.abs(now[i+2]-old[i+2]))/3;
          delta+=d;if(d>4)changed++;
        }
        return {mean:delta*4/now.length,changed:changed*4/now.length};
      },jpeg.toString('base64'));
      if(motion){
        (report.motion??=[]).push(motion);
        assert.ok(motion.mean>.1,'stalled frame in the surf region at '+name);
      }
    }
    if(metrics.scroll>metrics.inner || metrics.bad.length)report.errors.push({name,metrics});
  };
  if(flags['no-live']){
    // Deterministic service-unavailable response, for the separate fallback pass.
    await page.route(/https:\/\/(marine-api|api)\.open-meteo\.com\//,r=>r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:'[]'}));
  }
  page.on('console',e=>{if(e.type()==='error')report.errors.push(e.text().slice(-1100));
    if(e.type()==='warning')report.warnings.push(e.text().slice(-650));});
  page.on('pageerror',e=>report.errors.push(String(e)));
  page.on('requestfailed',r=>{
    const why=r.failure()?.errorText;
    if(why==='net::ERR_ABORTED')report.cancelled++;
    else report.failed.push({url:r.url().split('?')[0],why});
  });
  page.on('response',r=>{
    const url=new URL(r.url());
    report.requests[url.hostname]=(report.requests[url.hostname]||0)+1;
    if(r.status()>=400)report.httpErrors.push({path:url.pathname,status:r.status()});
  });
  page.setDefaultTimeout(9500);
  const btn=(name)=>page.getByRole('button',{name,exact:true}).first();
  const click=name=>btn(name).click();
  const modal=page.getByRole('dialog');
  async function fps(name,ms=2500){
    const sample=await page.evaluate(duration=>new Promise(resolve=>{
      let start=0,last=0;
      const deltas=[];
      const tick=t=>{
        if(!start)start=t;
        if(last)deltas.push(t-last);
        last=t;
        if(t-start<duration){requestAnimationFrame(tick);return;}
        deltas.sort((a,b)=>a-b);
        const p=q=>Number(deltas[Math.floor(q*(deltas.length-1))].toFixed(2));
        resolve({count:deltas.length,ms:t-start,fps:Number((deltas.length*1000/(t-start)).toFixed(1)),p50:p(.5),p95:p(.95),p99:p(.99),max:p(1)});
      };requestAnimationFrame(tick);
    }),ms);
    report.samples.push({name,...sample});
    console.log(label,name,sample.fps,'FPS',sample.p95,'ms p95');
  }
  async function waitView(mode){
    await page.waitForFunction(mode=>{
      const stage=document.querySelector('.stage');
      return !stage.classList.contains('in-flight') &&
        (mode==='3d' ? !stage.classList.contains('mapping') : stage.classList.contains('mapping'));
    },mode,{timeout:14500});
  }
  async function settings(){await click('Настройки симуляции');await pause(290);}
  async function closeSettings(){await click('Закрыть настройки симуляции');}
  async function preset(pattern){
    await settings();
    await modal.getByRole('button',{name:pattern}).first().click();
    await closeSettings();
    await pause(1690);
  }
  try{
    const t0=Date.now();
    await page.goto(flags.url,{waitUntil:'domcontentloaded',timeout:30000});
    await page.waitForFunction(()=>document.querySelector('.ocean-view canvas')?.style.opacity==='1',undefined,{timeout:20000});
    report.readyMs=Date.now()-t0;
    report.adapter=await page.evaluate(()=>{
      const gl=document.querySelector('.ocean-view canvas').getContext('webgl2');
      const ext=gl.getExtension('WEBGL_debug_renderer_info');
      return {vendor:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),
        size:[gl.drawingBufferWidth,gl.drawingBufferHeight],float:!!gl.getExtension('EXT_color_buffer_float')};
    });
    assert.match(await page.locator('.place').textContent(),/Най Харн/);
    await page.getByText('Обновляем прогноз',{exact:true}).waitFor({state:'hidden',timeout:15000});
    await pause(1550);
    report.start=await page.locator('.reading').innerText();
    await shot('01-drone');
    attach('first frame',report.readyMs);
    await fps('drone');
    if(flags.motion){
      const timeline=page.getByRole('slider',{name:'Временная шкала прогноза волн'});
      const now=Number(await timeline.inputValue());
      const delta=await page.evaluate(()=>13-new Date().getHours());
      const day=now+delta;
      await timeline.evaluate((el,n)=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,String(n));
        el.dispatchEvent(new Event('input',{bubbles:true}));
      },day);
      await pause(2250);
      assert.equal(Number(await timeline.inputValue()),day);
      await fps('daylight');
      const epoch=Date.now();
      for(let i=0;i<=30;i++){
        const wait=epoch+2000*i-Date.now();
        if(wait>0)await pause(wait);
        report.continuous.push(Date.now()-epoch);
        await shot('wave-'+String(i*2).padStart(2,'0'));
      }
      attach('one minute of surf',report.continuous.length);
      await page.locator('.current-time').click();
      await pause(1700);
    }
    await click('Условия для купания');
    await pause(320);await shot('02-swim');await click('Закрыть условия');
    await click('Вся бухта сверху');await pause(1690);await shot('03-above');
    await click('Полёт');await pause(300);
    for(const selector of ['.reading','.metrics','.time-dock','.camera-hud']){
      assert.ok(await page.locator(selector).isVisible(),selector+' missing in flight');
    }
    const slider=page.getByRole('slider',{name:'Временная шкала прогноза волн'});
    const hour=Number(await slider.inputValue());
    await slider.press('ArrowRight');
    assert.equal(Number(await slider.inputValue()),hour+1);
    await slider.press('ArrowLeft');
    assert.equal(Number(await slider.inputValue()),hour);
    await slider.blur();
    const heading=async()=>parseInt(await page.locator('.fly-readout [aria-label="Курс"]').textContent(),10);
    const startAngle=await heading();
    const delta=Math.PI*Math.min(860,height)/2.45;
    const sweeps=Math.ceil(delta/(width-112));
    for(let i=0;i<sweeps;i++){
      await page.mouse.move(60,height*.46);
      await page.mouse.down();await page.mouse.move(60+delta/sweeps,height*.46,{steps:20});await page.mouse.up();
    }
    await pause(760);
    const turn=Math.abs((await heading())-startAngle);
    attach('rotation',turn);
    assert.ok(Math.abs(turn-180)<=4,'camera turn was '+turn);
    await shot('04-inland');
    const before=await page.locator('.fly-readout').innerText();
    if(mobile){
      const button=await btn('Джойстик полёта').boundingBox();
      await page.mouse.move(button.x+57,button.y+57);await page.mouse.down();
      await page.mouse.move(button.x+80,button.y+25,{steps:6});await pause(490);await page.mouse.up();
    }else{
      await page.keyboard.down('w');await page.keyboard.down('q');await pause(560);
      await page.keyboard.up('w');await page.keyboard.up('q');
    }
    await pause(390);
    assert.notEqual(await page.locator('.fly-readout').innerText(),before);
    await shot('05-flight');
    await click('Вернуться к пляжу');await pause(1800);
    await click('Берег');await pause(1240);await shot('06-shore');
    await preset(/Сёрф/);await shot('07-surf');
    await click('Разрез');await pause(1250);await shot('08-section');
    const depths=[];
    for(const label of ['Низкая вода','Высокая вода']){
      await settings();await click(label);await closeSettings();await pause(1870);
      depths.push(await page.locator('.depth-readout').innerText());
      await shot(label==='Низкая вода'?'09-low':'10-high');
    }
    assert.notEqual(...depths);
    report.depths=depths;
    attach('tide profile');
    await click('Дрон');await pause(1430);
    await preset(/Штиль/);await shot('11-calm');
    await preset(/Шторм/);await shot('12-storm');
    await preset(/Цунами/);await shot('13-wave15');
    await settings();
    const sliders=modal.getByRole('slider');
    await sliders.nth(0).press('End');await sliders.nth(1).press('Home');
    await shot('14-stress-inputs');await closeSettings();await pause(1700);
    assert.match(await page.locator('.reading').innerText(),/18,0/);
    assert.match(await page.locator('.reading').innerText(),/3,0 с/);
    await shot('15-wave18');
    await fps('18m/3s');
    await settings();await click('Сбросить к текущему состоянию');await closeSettings();await pause(1810);
    assert.equal(await page.locator('.simulation-status').count(),0);
    assert.equal(await page.locator('.reading').innerText(),report.start);
    await shot('16-reset');attach('presets, stress, reset');
    await click('Отлететь в космос');
    await waitView('satellite');
    await pause(3300);await shot('17-earth');
    await click('3D');await waitView('3d');await shot('18-landed');
    await click('Карта');await waitView('satellite');await pause(3600);await shot('19-map');
    if(flags.extra){
      await click('Слои карты');await click('Глубины');await click('Пхукет');await pause(1900);
      await shot('19b-depth-thailand');assert.ok(await page.locator('.depth-key').isVisible());
      await click('Бали');await pause(1900);await shot('19c-depth-bali');
      await click('Слои карты');await click('Спутник');await click('Пхукет');await pause(1800);
      attach('both depth layers');
    }
    await click('Сплит');await pause(1900);await shot('20-split');
    await click('3D');await waitView('3d');await pause(300);attach('globe, map, split');
    if(!flags.quick) {
      await click('Проиграть таймлайн');await pause(1960);await click('Пауза таймлапса');
      const input=page.getByRole('slider',{name:'Временная шкала прогноза волн'});
      assert.ok(Number(await input.inputValue())>168);
      await input.press('End');
      assert.equal(Number(await input.inputValue()),336);
      await page.locator('.current-time').click();
      assert.equal(Number(await input.inputValue()),168);
      await click('Прогноз');await modal.getByRole('heading',{name:'Волны у берега',exact:true}).waitFor();
      await pause(340);await shot('21-details');
      for(const [tab,id] of [['История','22-history'],['Расчёт','23-model'],['Пляжи','24-nearby']]){
        await click(tab);await pause(tab==='Пляжи'?2300:280);await shot(id);
      }
      await click('Закрыть прогноз');
      if(mobile)await click('Другие действия');
      await click('Я на пляже');await pause(370);await shot('25-report');
      await modal.getByRole('button',{name:/По пояс/}).click();
      await click('Ровные волны');await click('Умеренный');await click('Красные флаги');
      await click('Сохранить наблюдение');await pause(320);await shot('26-result');
      await click('Посмотреть прогноз');
      await page.getByText('Не входите в воду',{exact:true}).waitFor();
      await shot('27-local-warning');attach('local report and warning');
      await click('Другие действия');await click('Утренняя сводка');await pause(360);await shot('28-brief');
      await click('Закрыть сводку');
      for(const beach of ['Ката','Рейли','Чавенг','Януй','Кута','Улувату']){
        await click('Выбрать пляж');
        await modal.locator('input').first().fill(beach);
        if(beach==='Ката')await shot('29-search');
        const found=modal.locator('button').filter({hasText:beach});
        if(await found.count()){
          const exact=found.filter({has:page.getByText(beach,{exact:true})});
          const target=await exact.count()?exact.first():found.first();
          await target.click();await pause(2350);await shot('beach-'+beach);
        }else{await page.keyboard.press('Escape');report.errors.push('Not found '+beach);}
      }
      attach('search, other beaches');
    }
    report.webgl=await page.evaluate(()=>[...document.querySelectorAll('canvas')].map(c=>{
      const gl=c.getContext('webgl2');
      return gl?{lost:gl.isContextLost(),error:gl.getError()}:null;
    }).filter(Boolean));
    assert.ok(report.webgl.length>0&&report.webgl.every(g=>!g.lost&&g.error===0));
  }catch(e){
    report.errors.push(String(e).slice(0,1250));
    await shot('error').catch(()=>{});
  }finally{
    await writeFile(join(dir,'report.json'),JSON.stringify(report,null,2));
    results.push(report);
    console.log(label,JSON.stringify({failed:report.failed.slice(0,3),errors:report.errors.slice(0,4),
      warnings:report.warnings.slice(0,3),httpErrors:report.httpErrors.slice(0,3),cancelled:report.cancelled}));
    await context.close();
  }
};
try{
 if(flags.device!=='mobile')await qc(false);
 if(flags.device!=='desktop')await qc(true);
} finally {await browser.close();}
if(results.some(r=>r.failed.length||r.errors.length||r.httpErrors.length||r.warnings.some(w=>/WebGL|shader|texture units/i.test(w))))process.exitCode=1;
