const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright-core');

test('Pilote · accès accueil, contexte de groupe et profils de démonstration isolés', async () => {
  const options = process.env.KC_CHROMIUM_PATH ? {executablePath:process.env.KC_CHROMIUM_PATH} : {};
  const browser = await chromium.launch(options);
  try {
    const page = await browser.newPage({locale:'fr-FR',serviceWorkers:'block'});
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      if (file==='js/shared/coaching.bundle.js' && process.env.KC_TEST_BUNDLE)
        return route.fulfill({path:process.env.KC_TEST_BUNDLE});
      if (['index.html','physical.html','css/physical.css','css/common.css','js/index.js','js/shared/coaching.bundle.js',
        'js/physical-programs.js','js/physical-demo.js','js/physical-metrics.js','js/physical-dashboard.js','js/physical.js'].includes(file))
        return route.fulfill({path:path.join(__dirname,'..',file)});
      return route.fulfill({body:'',contentType:'text/javascript'});
    });
    await page.addInitScript(() => {
      const params = new URLSearchParams(location.search);
      const trainer = params.get('view')==='trainer';
      const landing = location.pathname.endsWith('index.html');
      const pilot = params.has('pilot');
      window.calls = [];
      window.actor = {group_id:'A', group_name:'Groupe A', player_id:trainer?null:'self', player_name:'Camille', is_trainer:trainer};
      window.rows = landing || params.has('none') ? [] : [window.actor];
      window.supabase = {createClient:() => ({
        auth:{
          getSession:async () => ({data:{session:landing?null:{user:{id:'me'}}}}),
          onAuthStateChange:fn => { window.notifyAuth = fn; }
        },
        async rpc(name,p) {
          window.calls.push({name,p});
          if (name==='physical_access') {
            if (window.delay) await new Promise(resolve => { window.resumeRead = resolve; });
            return {data:window.rows};
          }
          if (name==='physical_week') return {data:{pilot,players:[{player_id:'self',player_name:'Camille'}],hoopers:[],activities:[],plan:null}};
          if (name==='physical_rests' || name==='physical_history') return {data:[]};
          throw Error(name);
        }
      })};
    });
    const base = 'https://mock.invalid/';
    await page.goto(base+'index.html');
    await page.waitForFunction(()=>window.notifyAuth);
    const staff = page.locator('#physicalHomeCard');
    const portal = page.locator('#playerPortalHomePhysicalCard');
    assert.equal(await staff.getAttribute('href'),null);
    assert.equal(await portal.getAttribute('href'),null);
    await page.evaluate(()=>{
      const a=window.KinballCoach.app;
      a.ensureWorkspace=async()=>{};
      a.runStartupDeferred=()=>{};
      a.currentUser={id:'me'};
      a.displayStaffLanding();
      a.startSecondaryStartupTasks();
    });
    await page.waitForFunction(()=>calls.some(c=>c.name==='physical_access'));
    assert.equal(await staff.isVisible(),false);
    await page.evaluate(()=>{
      const a=window.KinballCoach.app;
      window.rows=[window.actor];
      a.startSecondaryStartupTasks();
    });
    await staff.waitFor();
    assert.equal(await staff.getAttribute('href'),'physical.html');
    const context = (groupId,staffPreview) => page.evaluate(({groupId,staffPreview})=>{
      const a=window.KinballCoach.app;
      Object.assign(a.playerPortalState,{accesses:window.rows,groupId,staffPreview});
      a.refreshPlayerPortalIdentity();
    },{groupId,staffPreview});
    await context('A',false);
    assert.equal(await portal.getAttribute('href'),'physical.html?group=A');
    await context('B',false);
    assert.equal(await portal.getAttribute('href'),null);
    await context('A',true);
    assert.equal(await portal.getAttribute('href'),null);
    await page.evaluate(()=>{
      window.rows=[{...window.actor,is_trainer:true,player_id:null}];
      window.KinballCoach.app.startSecondaryStartupTasks();
    });
    await staff.waitFor();
    assert.equal(await staff.getAttribute('href'),'physical.html?view=trainer');
    await page.evaluate(()=>{
      window.delay=true;
      window.KinballCoach.app.startSecondaryStartupTasks();
    });
    await page.waitForFunction(()=>window.resumeRead);
    await page.evaluate(()=>{window.notifyAuth('SIGNED_OUT',null);window.resumeRead()});
    assert.equal(await staff.getAttribute('href'),null);
    await page.goto(base+'physical.html?view=trainer&none');
    await page.getByText(/Aucun accès joueur/).waitFor();
    assert.deepEqual(await page.evaluate(()=>calls.map(c=>c.name)),['physical_access']);
    await page.goto(base+'physical.html?pilot&group=A');
    await page.waitForSelector('[data-hooper]');
    assert.equal(await page.locator('#demoProfiles').count(),0);
    await page.goto(base+'physical.html?view=trainer');
    await page.waitForSelector('[data-plan]');
    assert.equal(await page.locator('#demoProfiles').count(),0);
    await page.goto(base+'physical.html?view=trainer&pilot');
    await page.waitForSelector('[data-plan]');
    assert.equal(await page.locator('.playerReport').count(),4);
    await page.click('[data-tab=history]');
    await page.waitForSelector('#metricChart svg');
    assert.match(await page.inputValue('#metricPlayer'),/^demo-/);
    await page.uncheck('#demoProfiles');
    await page.waitForSelector('#metricPlayer');
    assert.equal(await page.inputValue('#metricPlayer'),'self');
    assert.equal(await page.locator('#metricPlayer option').count(),1);
    assert.equal(await page.locator('#metricChart svg').count(),0);
    await page.check('#demoProfiles');
    await page.click('[data-tab=group]');
    await page.waitForSelector('[data-profile]');
    assert.equal(await page.locator('[data-profile]').count(),4);
    for(const width of [320,375,768,1280]){
      await page.setViewportSize({width,height:812});
      assert.equal(await page.evaluate(()=>innerWidth),width);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    }
    await page.click('[data-tab=daily]');
    await page.click('[data-plan]');
    await page.click('#close');
    await page.waitForSelector('dialog',{state:'hidden'});
    assert.ok(await page.evaluate(()=>calls.every(c=>['physical_access','physical_week','physical_history'].includes(c.name) && !JSON.stringify(c).includes('demo-'))));
    await page.evaluate(()=>window.notifyAuth('SIGNED_OUT',null));
    assert.equal(await page.innerText('#view'),'');
    assert.deepEqual(errors,[]);
  } finally {await browser.close()}
});
