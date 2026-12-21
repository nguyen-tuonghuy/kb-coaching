const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');

test('V1.2 · comparaison Hooper, navigation concurrente, choix de séance et lecture staff', async () => {
  const options = process.env.KC_CHROMIUM_PATH ? {executablePath:process.env.KC_CHROMIUM_PATH} : {};
  const browser = await chromium.launch(options);
  try {
    const page = await browser.newPage({locale:'fr-FR',serviceWorkers:'block'});
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      if (['physical.html','css/physical.css','css/common.css','js/physical-programs.js',
        'js/physical-metrics.js','js/physical-dashboard.js','js/physical-demo.js','js/physical.js'].includes(file))
        return route.fulfill({path:path.join(__dirname,'..',file)});
      return route.fulfill({body:'',contentType:'text/javascript'});
    });
    await page.addInitScript(() => {
      const params = new URLSearchParams(location.search);
      const staff = params.get('view')==='trainer';
      const coach = params.has('coach');
      const now = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(new Date());
      const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
      const monday=shift(now,-((new Date(now).getUTCDay()+6)%7));
      // Simule le changement de date civile pendant une lecture en cours.
      const nativeDateTimeFormat=Intl.DateTimeFormat;
      Intl.DateTimeFormat=new Proxy(nativeDateTimeFormat,{
        construct(target,args) {
          const native=Reflect.construct(target,args);
          if(args[0]!=='sv-SE') return native;
          return {format:(...values)=>window.overrideDay || native.format(...values)};
        }
      });
      window.advanceDay=()=>{window.overrideDay=shift(now,1);};

      const questionnaire={player_id:'self',day:now,sleep:3,stress:5,fatigue:6,soreness:2};
      const activity={A:[],B:[]};
      window.setActivityStatus=status=>{activity.B.forEach(row=>{row.status=status;});};
      window.calls=[];
      window.supabase = {createClient:() => ({
        auth:{
          getSession:async () => ({data:{session:{user:{id:'me'}}}}),
          onAuthStateChange:fn => { window.notifyAuth = fn; }
        },
        async rpc(name,p) {
          window.calls.push({name,p});
          if(name==='physical_access') return {data:['A','B'].map(group_id=>({
            group_id,group_name:group_id,player_name:'Joueur',player_id:staff?null:'self',
            is_trainer:staff,can_manage_plan:staff&&!coach
          }))};
          if(name==='physical_week') return {data:{
            players:[{player_id:'self',player_name:'Joueur'}],
            hoopers:p.p_start===monday?[questionnaire]:[],
            activities:activity[p.p_group_id],pilot:false,plan:{start_day:monday}
          }};
          if(name==='physical_hooper_baseline') {
            if(p.p_group_id==='A') {
              await new Promise(resolve=>{window.releaseA=resolve;});
              return {data:{count:14,hooper:28,sleep:7,stress:7,fatigue:7,soreness:7}};
            }
            return {data:{count:4,hooper:12,sleep:2,stress:4,fatigue:4,soreness:2}};
          }
          if(name==='physical_rests') return {data:[]};
          if(name==='physical_save_activity') {
            activity[p.p_group_id]=[{id:'activity1',player_id:p.p_player_id,name:p.p_name,
              day:p.p_day,minutes:p.p_minutes,rpe:p.p_rpe,distance:p.p_distance,
              task:p.p_task,status:p.p_status}];
            return {data:'activity1'};
          }
          if(name==='physical_history') {
            const rows=[];
            for(const i of [0,-1,-3,-14,-15]) {
              rows.push({player_id:'self',day:shift(now,i),rest:i===-1,
                minutes:i===-1?0:null,charge:i===-1?0:null,hooper:16,sleep:3,stress:5,fatigue:6,soreness:2});
            }
            return {data:rows};
          }
          throw Error(name);
        }
      })};
    });
    const base='https://mock.invalid/physical.html';
    await page.goto(base+'?group=A');
    await page.waitForFunction(()=>window.releaseA);
    await page.waitForSelector('[data-hooper]');
    assert.match(await page.innerText('#view'),/y compris les jours de repos/);
    await page.selectOption('#access','1');
    await page.getByText('4/14 questionnaires renseignés', {exact:false}).waitFor();
    assert.match(await page.locator('.hooperBaselineTable tr').nth(1).innerText(),/Total\s+12\s+\+4/);
    assert.match(await page.locator('.hooperBaselineTable tr').nth(4).innerText(),/Fatigue\s+4\s+\+2/);
    await page.evaluate(()=>window.releaseA());
    assert.match(await page.innerText('#hooperBaseline'),/4\/14/);
    assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='physical_hooper_baseline').length),2);
    const currentDay = await page.inputValue('#date');
    const baselineRequest = await page.evaluate(()=>calls.filter(c=>c.name==='physical_hooper_baseline').at(-1).p);
    assert.deepEqual(baselineRequest,{p_group_id:'B',p_player_id:'self',p_day:currentDay});
    await page.click('[data-task="0"]');
    assert.match(await page.innerText('#fields'),/pas encore d’adaptation automatique/);
    assert.equal(await page.locator('[name=status]').count(),0);
    assert.equal(await page.getByText('Séance effectuée',{exact:false}).count(),0);
    await page.fill('[name=minutes]','25');
    await page.fill('[name=rpe]','4');
    await page.click('#entry button.primary');
    await page.waitForSelector('dialog',{state:'hidden'});
    await page.waitForSelector('[data-edit]');
    assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='physical_save_activity').at(-1).p.p_status),'done');
    for (const status of ['adapted','substituted']) {
      await page.evaluate(status=>window.setActivityStatus(status),status);
      const loads=await page.evaluate(()=>calls.filter(c=>c.name==='physical_week').length);
      await page.click('#today');
      await page.waitForFunction(n=>calls.filter(c=>c.name==='physical_week').length>n,loads);
      await page.waitForSelector('[data-edit]');
      await page.click('[data-edit]');
      assert.equal(await page.locator('[name=status]').count(),0);
      await page.fill('[name=minutes]','26');
      await page.click('#entry button.primary');
      await page.waitForSelector('dialog',{state:'hidden'});
      await page.waitForSelector('[data-edit]');
      assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='physical_save_activity').at(-1).p.p_status),status);
    }
    await page.selectOption('#access','0');
    await page.waitForFunction(()=>calls.filter(c=>c.name==='physical_hooper_baseline'&&c.p.p_group_id==='A').length===2);
    await page.evaluate(()=>{window.advanceDay();window.releaseA();});
    await page.getByText('Le jour a changé.',{exact:false}).waitFor();
    assert.equal(await page.locator('.hooperBaselineTable').count(),0);
    await page.click('#hooperBaseline [data-today]');
    await page.waitForSelector('[data-hooper]');
    assert.equal(await page.locator('#hooperBaseline').count(),0);
    await page.evaluate(()=>{window.overrideDay=null;});
    await page.click('#today');
    await page.waitForFunction(()=>calls.filter(c=>c.name==='physical_hooper_baseline'&&c.p.p_group_id==='A').length===3);
    await page.evaluate(()=>{window.notifyAuth('SIGNED_OUT',null);window.releaseA();});
    assert.equal(await page.innerText('#view'),'');
    await page.goto(base+'?view=trainer&coach&group=A');
    await page.waitForSelector('[data-tab=history]');
    assert.equal(await page.locator('[data-plan]').count(),0);
    assert.match(await page.innerText('#dailyContent'),/Calendrier en lecture seule/);
    await page.click('[data-tab=group]');
    await page.waitForSelector('[data-profile]');
    assert.match(await page.innerText('.comparison'),/Hooper · \d+\/\d+ questionnaires renseignés/);
    await page.click('[data-profile]');
    await page.selectOption('#metricKind','hooperDaily');
    assert.equal(await page.locator('#metricChart svg').count(),5);
    assert.ok(await page.locator('.hooperMean circle').count()>0);
    assert.ok(await page.locator('.hooperActual circle').count()>0);
    for (const label of ['Total Hooper','Sommeil','Stress','Fatigue ressentie','Courbatures']) {
      assert.equal(await page.getByRole('columnheader',{name:label+' · moyenne (14 j.)',exact:true}).count(),1);
    }
    const cells = await page.locator('.metricScroll tbody tr').first().locator('td').allTextContents();
    assert.deepEqual(cells,['16','16','3','3','5','5','6','6','2','2','3/14']);
    assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='physical_hooper_baseline').length),0);
    await page.selectOption('#metricWeeks','18');
    await page.waitForFunction(()=>calls.some(c=>c.name==='physical_history'&&c.p.p_weeks===21));
    await page.waitForSelector('#metricChart svg');
    for (const width of [320,375,768,1280]) {
      await page.setViewportSize({width,height:812});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    }
    await page.setViewportSize({width:320,height:812});
    const scrollRegion=page.locator('.metricScroll');
    assert.equal(await scrollRegion.getAttribute('tabindex'),'0');
    assert.ok(await scrollRegion.evaluate(el=>el.scrollWidth>el.clientWidth));
    await scrollRegion.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(()=>document.querySelector('.metricScroll').scrollLeft>0);
    await page.goto(base+'?view=trainer&group=A');
    await page.waitForSelector('[data-plan]');
    assert.equal(await page.locator('[data-plan]').count(),1);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
