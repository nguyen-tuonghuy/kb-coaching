// Exécuter avec playwright-core et Chromium. Le navigateur n'accède à aucun service distant.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');

test('Prépa physique · droits, double envoi, journal et fermeture après succès', async () => {
  const options = process.env.KC_CHROMIUM_PATH ? {executablePath:process.env.KC_CHROMIUM_PATH} : {};
  const browser = await chromium.launch(options);
  try {
    const page = await browser.newPage({locale:'fr-FR',serviceWorkers:'block'});
    page.setDefaultTimeout(3000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      if (['physical.html','css/physical.css','css/common.css','js/physical-programs.js','js/physical-metrics.js','js/physical-dashboard.js','js/physical.js'].includes(file))
        return route.fulfill({path:path.join(__dirname,'..',file)});
      return route.fulfill({body:'',contentType:'text/javascript'});
    });
    await page.addInitScript(() => {
      const week = {players:[],hoopers:[],activities:[],plan:null};
      window.calls = [];
      let rests = [];
      const trainer = location.search.includes('trainer');
      window.supabase = {createClient:() => ({
        auth:{
          getSession:async () => ({data:{session:{user:{id:'me'}}}}),
          onAuthStateChange:fn => { window.notifyAuth = fn; }
        },
        async rpc(name,p) {
          window.calls.push({name,p});
          if (name==='physical_access') return {data:['A','B'].map(group_id => ({
            group_id, group_name:group_id, player_id:trainer ? null : 'self', player_name:'Joueur', is_trainer:trainer
          }))};
          if (name==='physical_week') {
            if (trainer) week.players = [
              {player_id:'aa',player_name:'Alex <img src=x>'},
              {player_id:'bb',player_name: 'Nina'}
            ];
            return {data:week};
          }
          if (name==='physical_rests') return {data:rests};
          if (name==='physical_set_rest') {
            rests = p.p_rest ? [p.p_day] : [];
            return {data:null};
          }
          if (name==='physical_history') {
            if (p.p_group_id==='B') return {error:{code:'42501'}};
            if (window.delay) await new Promise(resolve => { window.resumeRead = resolve; });
            const rows = [];
            for (let i=0;i<7*p.p_weeks;i++) {
              if (i>=14 && i<21) continue;
              const day = new Date(Date.parse(p.p_start)+(6-i)*86400000).toISOString().slice(0,10);
              rows.push({player_id:'aa',day,minutes:i%7?30:0,charge:i%7?180:0,rest:i%7===0,hooper:13});
            }
            return {data:rows};
          }
          if (name==='physical_save_hooper') {
            week.hoopers = [{day:p.p_day, player_id:p.p_player_id, sleep:p.p_sleep, stress:p.p_stress,
              fatigue:p.p_fatigue, soreness:p.p_soreness}];
            return {data:null};
          }
          if (name==='physical_save_activity') {
            await new Promise(resolve => setTimeout(resolve,80));
            week.activities = [{id:'one', player_id:p.p_player_id, name:p.p_name, day:p.p_day,
              minutes:p.p_minutes, rpe:p.p_rpe, distance:p.p_distance, status:p.p_status, task:p.p_task}];
            return {data:'one'};
          }
          if (name==='physical_delete_activity') {
            week.activities = [];
            return {data:null};
          }
          throw Error(name);
        }
      })};
    });
    await page.goto('https://mock.invalid/physical.html');
    await page.waitForSelector('#access');
    assert.equal(await page.inputValue('#access'),'');
    assert.equal(await page.evaluate(()=>calls.length),1);
    await page.selectOption('#access','1');
    await page.waitForSelector('.physicalQuickAdd');
    for (const width of [320,375,768,1280]) {
      await page.setViewportSize({width,height:812});
      assert.equal(await page.evaluate(()=>innerWidth),width);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    }
    await page.setViewportSize({width:320,height:750});
    await page.locator('details:has(#restDays) summary').click();
    await page.click('[data-rest]');
    await page.click('#entry button.primary');
    await page.waitForSelector('[data-rest][aria-pressed=true]',{state:'attached'});
    await page.locator('details:has(#restDays) summary').click();
    await page.click('[data-rest][aria-pressed=true]');
    await page.click('#entry button.primary');
    await page.waitForSelector('[data-rest]',{state:'attached'});
    assert.deepEqual(await page.evaluate(()=>calls.filter(c=>c.name==='physical_set_rest').map(c=>c.p.p_rest)), [true,false]);
    assert.equal(await page.evaluate(()=>calls.some(c=>c.name==='physical_history')),false);
    await page.click('[data-hooper]');
    assert.equal(await page.locator('#entry :checked').count(),0);
    assert.ok(await page.evaluate(()=>document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth));
    for (const [k,v] of Object.entries({sleep:1,stress:7,fatigue:4,soreness:2}))
      await page.check('[name="'+k+'"][value="'+v+'"]');
    await page.click('#entry button.primary');
    await page.waitForSelector('[data-hooper]');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'notice');
    assert.match(await page.innerText('#view'),/14 \/ 28/);
    await page.click('[data-hooper]');
    assert.equal(await page.locator('#entry :checked').count(),4);
    await page.click('#close');
    await page.click('.physicalQuickAdd');
    await page.fill('[name="activity"]','Natation <img src=x>');
    await page.fill('[name="minutes"]','60');
    await page.fill('[name="rpe"]','4.5');
    await page.evaluate(() => {
      const form = document.getElementById('entry');
      form.requestSubmit();
      form.requestSubmit();
    });
    await page.waitForSelector('[data-edit]');
    const saves = await page.evaluate(()=>calls.filter(c=>c.name==='physical_save_activity'));
    assert.equal(saves.length,1);
    assert.equal(saves[0].p.p_group_id,'B');
    assert.equal(saves[0].p.p_player_id,'self');
    assert.equal(saves[0].p.p_status,'free');
    assert.match(await page.innerText('#view'),/270/);
    assert.equal(await page.locator('#view img').count(),0);
    await page.click('[data-edit]');
    assert.equal(await page.isEnabled('#close'),true);
    await page.click('#close');
    await page.waitForSelector('dialog',{state:'hidden'});
    await page.click('[data-edit]');
    await page.fill('[name="minutes"]','40');
    await page.click('#entry button.primary');
    await page.waitForSelector('dialog',{state:'hidden'});
    await page.waitForSelector('[data-edit]');
    assert.match(await page.innerText('#view'),/180/);
    await page.click('[data-edit]');
    page.once('dialog', d=>d.accept());
    await page.click('#remove');
    await page.waitForSelector('.physicalQuickAdd');
    assert.equal(await page.locator('[data-edit]').count(),0);
    await page.evaluate(()=>window.notifyAuth('SIGNED_OUT',null));
    assert.equal(await page.innerText('#view'),'');
    await page.goto('https://mock.invalid/physical.html?view=trainer');
    await page.selectOption('#access','0');
    await page.fill('#date','2025-01-12');
    await page.waitForSelector('[data-tab=group]');
    await page.click('[data-tab=group]');
    await page.waitForSelector('[data-profile]');
    assert.equal(await page.locator('#view img').count(),0);
    assert.equal(await page.locator('[data-rest]').count(),0);
    assert.match(await page.innerText('.comparison'),/Non renseigné/);
    await page.locator('.missingDays summary').first().click();
    assert.match(await page.innerText('.comparison'),/janv/);
    await page.selectOption('#metricSort','charge');
    assert.equal(await page.locator('[data-profile]').first().getAttribute('data-profile'),'0');
    await page.check('#gapsOnly');
    assert.equal(await page.locator('[data-profile]').count(),1);
    await page.uncheck('#gapsOnly');
    await page.click('[data-profile="0"]');
    assert.equal(await page.locator('#metricChart svg').count(),2);
    assert.equal(await page.locator('.metricScroll tbody tr').count(),4);
    assert.equal(await page.locator('#metricChart figure:first-child circle').count(),3);
    await page.selectOption('#metricKind','form');
    const ticks = await page.locator('#metricChart figure:first-child text').evaluateAll(nodes =>
      nodes.slice(0,3).map(n=>({y:Number(n.getAttribute('y')),label:n.textContent})));
    assert.equal(ticks[0].label,'0');
    assert.ok(ticks[1].y-ticks[0].y>=20 && ticks[2].y-ticks[1].y>=20);
    await page.selectOption('#metricWeeks','18');
    await page.waitForSelector('.metricScroll tbody tr:nth-child(18)');
    assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='physical_history').at(-1).p.p_weeks),21);
    await page.selectOption('#metricKind','acwr');
    for (const width of [320,375,768,1280]) {
      await page.setViewportSize({width,height:812});
      assert.equal(await page.evaluate(()=>innerWidth),width);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    }
    await page.selectOption('#metricPlayer','bb');
    assert.equal(await page.locator('#metricChart svg').count(),0);
    await page.selectOption('#metricPlayer','aa');
    await page.click('[data-tab=daily]');
    assert.match(await page.innerText('#dailyContent'), /Repos déclaré/);
    await page.evaluate(()=>{window.delay=true;});
    await page.click('#prev');
    await page.waitForFunction(()=>window.resumeRead);
    await page.selectOption('#access','1');
    await page.click('[data-tab=history]');
    await page.waitForSelector('[data-history-retry]');
    await page.evaluate(()=>window.resumeRead());
    assert.match(await page.innerText('#metricContent'), /indisponible/);
    assert.equal(await page.locator('#metricChart').count(),0);
    await page.evaluate(()=>window.notifyAuth('SIGNED_OUT',null));
    assert.equal(await page.innerText('#view'),'');
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
