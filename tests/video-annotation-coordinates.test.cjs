const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const vm = require('node:vm');

const root = resolve(__dirname, '..');
const sandbox = {window:{}};
vm.runInNewContext(readFileSync(resolve(root, 'js/video-annotations.js'), 'utf8'), sandbox);
const {imageRect,point,drawShape} = sandbox.window.KinballVideoAnnotations;
const closeTo = (actual, expected, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected}`);

test('annotation geometry covers six format pairs, four zooms and image edges', () => {
  const layouts = [
    [[16,9],[16,9],'none'], [[9,16],[16,9],'sides'], [[16,9],[9,16],'top'],
    [[4,3],[16,9],'sides'], [[1,1],[16,9],'sides'], [[9,16],[9,16],'none']
  ];
  for (const [[iw,ih],[vw,vh],bars] of layouts) {
    for (const zoom of [.8,1,1.25,1.5]) {
      const w = vw*40*zoom, h = vh*40*zoom;
      const frame = imageRect(w,h,iw,ih,'contain','50% 50%');
      closeTo(frame.width/frame.height,iw/ih);
      closeTo(frame.width+2*frame.left,w);
      closeTo(frame.height+2*frame.top,h);
      const bounds = {...frame,left:frame.left+37,top:frame.top+59};
      for (const [x,y] of [[.01,.01],[.99,.01],[.99,.99],[.01,.99]]) {
        const p = point(bounds,bounds.left+x*frame.width,bounds.top+y*frame.height);
        closeTo(p.x*iw,x*iw);
        closeTo(p.y*ih,y*ih);
      }
      if(bars==='sides')assert.equal(point(bounds,38,bounds.top+frame.height/2),null);
      if(bars==='top')assert.equal(point(bounds,bounds.left+frame.width/2,60),null);
      if(bars==='none'){closeTo(frame.left,0);closeTo(frame.top,0);}
      const clamped=point(bounds,bounds.left-5,bounds.top+frame.height+5,true);
      assert.equal(clamped.x,0);
      assert.equal(clamped.y,1);
    }
  }
  const aligned = imageRect(160,90,90,160,'contain','100% 0%');
  closeTo(aligned.left + aligned.width,160);
  closeTo(aligned.top,0);
  assert.equal(imageRect(160,90,0,0,'contain','50% 50%'),null);
});

test('arrow head, ellipse, line and freehand stroke scale with image resolution', () => {
  const shapes = [
    {tool:'arrow',x1:.12,y1:.3,x2:.81,y2:.71},
    {tool:'line',x1:.1,y1:.1,x2:.4,y2:.7},
    {tool:'circle',x1:.15,y1:.21,x2:.5,y2:.6},
    {tool:'pen',points:[{x:.1,y:.3},{x:.2,y:.6},{x:.4,y:.8}]}
  ];
  function rendered(shape, scale) {
    const metrics = [], ctx = {
      save(){},restore(){},beginPath(){},closePath(){},fill(){},
      moveTo(...p){metrics.push(...p);},lineTo(...p){metrics.push(...p);},
      ellipse(x,y,rx,ry){metrics.push(x,y,rx,ry);},stroke(){metrics.push(this.lineWidth);}
    };
    drawShape(ctx,shape,180*scale,320*scale);
    return metrics.map(value=>value/scale);
  }
  for(const shape of shapes) {
    const capture=rendered(shape,1);
    for(const scale of [.63,2,3.55]) rendered(shape,scale).forEach((value,i)=>closeTo(value,capture[i]));
  }
});

const {chromium,devices} = require('playwright-core');
// Synthetic 360×640 VP8 frame with a green square centered at (290, 158).
const film = readFileSync(resolve(root,'tests/fixtures/video-annotation-portrait.webm'));
const origin = 'https://kinball.test';
const red = ([r,g,b])=>r>150&&r>g+60&&r>b+60;
const green = ([r,g,b])=>g>140&&g>r+80&&g>b+80;

async function openPlayer(browser, options, {player=false,notes=[]}={}) {
  const context = await browser.newContext({...options,serviceWorkers:'block'});
  try {
    await context.route('**/*', async route=>{
      const url = new URL(route.request().url());
      if(url.hostname==='cdn.jsdelivr.net')return route.fulfill({contentType:'text/javascript',body:''});
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/fixture.webm'){
        const start=Number(/^bytes=(\d+)-/.exec(route.request().headers().range||'')?.[1]||0);
        const headers={'Accept-Ranges':'bytes'};
        if(route.request().headers().range)headers['Content-Range']=`bytes ${start}-${film.length-1}/${film.length}`;
        return route.fulfill({status:headers['Content-Range']?206:200,contentType:'video/webm',headers,body:film.subarray(start)});
      }
      if(!/^\/(videos\.html|css\/[a-z.-]+|js\/[a-z.-]+|kinball-brand\/[a-z.-]+)$/.test(url.pathname))return route.abort();
      return route.fulfill({path:resolve(root,'.'+url.pathname)});
    });
    await context.addInitScript(({player,notes})=>{
      const video={id:'v1',title:'Service',seen_by_me:true,status:'reviewed'};
      window.noteFixture={notes, writes:[], fail:false};
      const response=data=>({data,error:null});
      window.supabase={createClient:()=>({
        auth:{getSession:async()=>response({session:{user:{id:player?'player':'coach'}}})},
        rpc:async(name,args)=>{
          if(name==='get_my_player_access')return response([{group_id:'g1',player_id:'p1',player_name:'Alex',group_name:'Bleus'}]);
          if(name==='get_player_video_config')return response([{player_id:'p1',player_name:'Alex'}]);
          if(name==='get_player_videos')return response([video]);
          if(name==='get_player_video_notes')return response(window.noteFixture.notes);
          if(name==='add_player_video_note'||name==='update_player_video_note'){
            const fixture=window.noteFixture;
            fixture.writes.push(structuredClone(args));
            if(fixture.fail)return {data:null,error:{message:'Sauvegarde de test indisponible'}};
            const note={id:args.p_note_id||'new',author_user_id:'coach',note_time_ms:args.p_note_time_ms,note_text:args.p_note_text,
              snapshot_data_url:args.p_snapshot_data_url,drawing_data:args.p_drawing_data};
            fixture.notes=fixture.notes.filter(n=>n.id!==note.id).concat(note);
          }
          return response(null);
        },
        functions:{invoke:async()=>response({stream_url:location.origin+'/fixture.webm'})}
      })};
    },{player,notes});
    const page=await context.newPage();
    await page.goto(origin+'/videos.html?group=g1'+(player?'':'&player=p1'));
    await page.waitForFunction(()=>state.videos.length===1);
    await page.evaluate(()=>openVideo('v1'));
    await page.waitForFunction(()=>document.querySelector('#video').readyState>=2);
    return {context,page};
  } catch(error) {
    await context.close();
    throw error;
  }
}

async function sample(page, source, x, y, radius=0) {
  return page.evaluate(async ({source,x,y,radius})=>{
    const img=new Image();
    img.src=source;
    await img.decode();
    const canvas=document.createElement('canvas');
    canvas.width=img.width;
    canvas.height=img.height;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(img,0,0);
    const raw=ctx.getImageData(Math.round(x)-radius,Math.round(y)-radius,2*radius+1,2*radius+1).data;
    const samples=[];
    for(let i=0;i<raw.length;i+=4)samples.push(Array.from(raw.slice(i,i+3)));
    return samples;
  },{source,x,y,radius});
}
const screenshot = async page=>'data:image/png;base64,'+(await page.screenshot({scale:'css'})).toString('base64');
const coordinates = async page=>{
  await page.locator('#video').scrollIntoViewIfNeeded();
  return page.evaluate(()=>{
    const r=document.querySelector('#video').getBoundingClientRect();
    const w=r.height*180/320;
    return {x:r.left+(r.width-w)/2,y:r.top,width:w,height:r.height,videoLeft:r.left};
  });
};
const target = box=>({x:box.x+box.width*145/180,y:box.y+box.height*79/320});
async function mouseStroke(page, end) {
  await page.mouse.move(end.x-35,end.y+25);
  await page.mouse.down();
  await page.mouse.move(end.x,end.y,{steps:4});
  await page.mouse.up();
}

test('Chromium keeps a real portrait video marker aligned through save, resize, edit and player view',async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/chromium',headless:true});
  t.after(()=>browser.close());
  const {context,page}=await openPlayer(browser,{viewport:{width:1280,height:900},deviceScaleFactor:1});
  let note;
  try {
    await page.locator('#annotationModeBtn').click();
    let box=await coordinates(page);
    const end=target(box);
    assert.ok((await sample(page,await screenshot(page),end.x,end.y)).some(green));
    await page.mouse.move(box.videoLeft+10,end.y);
    await page.mouse.down();
    await page.mouse.move(end.x,end.y);
    await page.mouse.up();
    assert.equal(await page.evaluate(()=>state.shapes.length),0);
    await mouseStroke(page,end);
    assert.ok((await sample(page,await screenshot(page),end.x-3,end.y+2,2)).some(red));
    await page.evaluate(()=>{window.noteFixture.fail=true;});
    await page.locator('#saveNote').click();
    await page.waitForFunction(()=>document.querySelector('#noteStatus').textContent.includes('indisponible'));
    assert.equal(await page.evaluate(()=>state.shapes.length),1);
    await page.evaluate(()=>{window.noteFixture.fail=false;});
    await page.locator('#saveNote').click();
    await page.locator('[data-open-note="new"]').waitFor();
    assert.equal(await page.evaluate(()=>state.shapes.length),0);
    note=await page.evaluate(()=>window.noteFixture.notes[0]);
    assert.equal(note.drawing_data.version,2);
    closeTo(note.drawing_data.shapes[0].x2,145/180,.005);
    closeTo(note.drawing_data.shapes[0].y2,79/320,.005);
    assert.ok((await sample(page,note.snapshot_data_url,282,163,3)).some(red));
    assert.equal(await page.locator('#noteList .noteThumb').getAttribute('src'),note.snapshot_data_url);
    await page.locator('[data-open-note="new"]').click();
    assert.equal(await page.locator('.notePopupImage').getAttribute('src'),note.snapshot_data_url);
    await page.locator('#closeNotePopup').click();
    for(const zoom of [.8,1,1.25,1.5]){
      await page.evaluate(zoom=>{document.documentElement.style.zoom=zoom;},zoom);
      await page.setViewportSize(zoom===1?{width:820,height:980}:{width:980,height:850});
      await page.locator('#videoStage').evaluate((stage,zoom)=>{stage.style.width=zoom===1?'85%':'';},zoom);
      box=await coordinates(page);
      const tip=target(box);
      await page.waitForFunction(expected=>Math.abs(document.querySelector('#overlay').getBoundingClientRect().width-expected)<1,box.width);
      assert.ok(await page.locator('#overlay').evaluate(c=>Math.abs(c.width-c.getBoundingClientRect().width*devicePixelRatio)<=1));
      assert.ok((await sample(page,await screenshot(page),tip.x-3,tip.y+2,2)).some(red));
    }
    await page.evaluate(()=>{document.documentElement.style.zoom=1;});
    await page.locator('[data-edit-note="new"]').click();
    assert.equal(await page.evaluate(()=>state.shapes[0].x2),note.drawing_data.shapes[0].x2);
    await page.locator('#noteText').fill('Revu');
    await page.waitForFunction(()=>!document.querySelector('#video').seeking);
    await page.locator('#saveNote').click();
    await page.waitForFunction(()=>window.noteFixture.notes[0]?.note_text==='Revu');
    const edited=await page.evaluate(()=>window.noteFixture.notes[0]);
    assert.deepEqual(edited,{...note,note_text:'Revu'});
    note=edited;
  } finally {await context.close();}
  const mobile = await openPlayer(browser,{...devices['Pixel 7']},{player:true,notes:[note]});
  try {
    await mobile.page.locator('[data-open-note="new"]').click();
    assert.equal(await mobile.page.locator('.notePopupImage').getAttribute('src'),note.snapshot_data_url);
    await mobile.page.locator('#closeNotePopup').click();
    const box=await coordinates(mobile.page),tip=target(box);
    assert.ok((await sample(mobile.page,await screenshot(mobile.page),tip.x-2,tip.y+1,2)).some(red));
    assert.equal(await mobile.page.locator('#annotationModeBtn').isVisible(),false);
    assert.equal(await mobile.page.locator('#overlay').evaluate(c=>getComputedStyle(c).pointerEvents),'none');
    assert.ok(await mobile.page.locator('#overlay').evaluate(c=>Math.abs(c.width-c.getBoundingClientRect().width*devicePixelRatio)<=1));
    await mobile.page.setViewportSize({width:840,height:430});
    const rotated=target(await coordinates(mobile.page));
    assert.ok((await sample(mobile.page,await screenshot(mobile.page),rotated.x-2,rotated.y+1,2)).some(red));
  } finally {await mobile.context.close();}
  const legacy={...note,id:'old',note_time_ms:1000,note_text:'Ancien repère',
    drawing_data:[{tool:'arrow',width:4,x1:.45,y1:.3,x2:.6,y2:.4}]};
  const coach=await openPlayer(browser,{...devices['Pixel 7']},{notes:[legacy]});
  try {
    const {page,context}=coach;
    const cdp=await context.newCDPSession(page);
    const touch=async (type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points});
    await page.locator('[data-open-note="old"]').tap();
    assert.equal(await page.locator('.notePopupImage').getAttribute('src'),legacy.snapshot_data_url);
    await page.locator('#closeNotePopup').tap();
    assert.equal(await page.evaluate(()=>state.shapes.length),0);
    await coordinates(page);
    const viewport=page.viewportSize();
    const before=await page.evaluate(()=>scrollY);
    const x=Math.round(viewport.width/2);
    await touch('touchStart',[{x,y:Math.round(viewport.height*.65)}]);
    for(const ratio of [.55,.45,.35,.25])await touch('touchMove',[{x,y:Math.round(viewport.height*ratio)}]);
    await touch('touchEnd',[]);
    await page.waitForFunction(scroll=>Math.abs(scrollY-scroll)>20,before);
    await page.locator('[data-edit-note="old"]').tap();
    assert.equal(await page.locator('#legacySnapshot').getAttribute('src'),legacy.snapshot_data_url);
    await page.locator('#noteText').fill('Commentaire corrigé');
    await page.locator('#saveNote').tap();
    await page.waitForFunction(()=>window.noteFixture.notes[0]?.note_text==='Commentaire corrigé');
    const original=await page.evaluate(()=>window.noteFixture.notes[0]);
    assert.deepEqual(original.drawing_data,legacy.drawing_data);
    assert.equal(original.snapshot_data_url,legacy.snapshot_data_url);
    assert.equal(original.note_time_ms,legacy.note_time_ms);
    await page.locator('[data-edit-note="old"]').tap();
    await page.locator('#redrawLegacy').tap();
    const bounds=await coordinates(page);
    const tip=target(bounds);
    assert.equal(await page.locator('#overlay').evaluate(c=>getComputedStyle(c).touchAction),'none');
    await touch('touchStart',[{x:Math.round(tip.x-20),y:Math.round(tip.y+18)}]);
    await touch('touchMove',[{x:Math.round(tip.x),y:Math.round(tip.y)}]);
    await touch('touchEnd',[]);
    assert.equal(await page.evaluate(()=>state.shapes.length),1);
    await page.waitForFunction(()=>!document.querySelector('#video').seeking);
    await page.locator('#saveNote').click();
    await page.waitForFunction(()=>window.noteFixture.notes[0]?.drawing_data?.version===2,undefined,{timeout:5000}).catch(async error=>{
      const details=await page.evaluate(()=>({
        status:document.querySelector('#noteStatus').textContent, ready:document.querySelector('#video').readyState,
        time:document.querySelector('#video').currentTime,writes:window.noteFixture.writes.length,
        shapes:state.shapes.length,redrawingLegacy,editingNoteId:state.editingNoteId
      }));
      throw new Error(JSON.stringify(details),{cause:error});
    });
    const revised=await page.evaluate(()=>window.noteFixture.notes[0]);
    closeTo(revised.drawing_data.shapes[0].x2,145/180,.015);
    assert.ok((await sample(page,revised.snapshot_data_url,282,163,4)).some(red));
  } finally {await coach.context.close();}

});
