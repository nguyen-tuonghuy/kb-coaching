/* Shared pure utilities. Keep legacy parsing semantics; no DOM or network effects. */
(() => {
  const kc=window.KinballCoach ||= {};
  function escapeHtml(v){
    return String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
  }
  function matchYoutubeId(raw){
    const value=(raw||'').trim();
    if(/^[\w-]{11}$/.test(value))return value;
    try{
      const u=new URL(value);
      if(u.hostname==='youtu.be')return u.pathname.split('/').filter(Boolean)[0]||'';
      if(u.searchParams.get('v'))return u.searchParams.get('v');
      const parts=u.pathname.split('/').filter(Boolean);
      const i=parts.findIndex(x=>['embed','shorts','live'].includes(x));
      return i>=0?parts[i+1]||'':'';
    }catch{return ''}
  }
  function parseMatchVideoTime(value){
    const raw=String(value||'').trim();
    if(!raw)return 0;
    const parts=raw.split(':').map(x=>Number(x));
    if(parts.some(x=>!Number.isFinite(x)||x<0))return 0;
    if(parts.length===3)return parts[0]*3600+parts[1]*60+parts[2];
    if(parts.length===2)return parts[0]*60+parts[1];
    if(parts.length===1)return parts[0];
    return 0;
  }
  function formatMatchVideoTime(seconds){
    const n=Math.max(0,Number(seconds)||0),s=Math.floor(n),m=Math.floor(s/60),h=Math.floor(m/60);
    const mm=h?String(m%60).padStart(2,'0'):String(m),ss=String(s%60).padStart(2,'0');
    return h?`${h}:${mm}:${ss}`:`${mm}:${ss}`;
  }
  function newUuid(){
    const g=typeof crypto!=='undefined'?crypto:null;
    if(g&&typeof g.randomUUID==='function')return g.randomUUID();
    const b=new Uint8Array(16);
    if(g&&typeof g.getRandomValues==='function')g.getRandomValues(b);
    else for(let i=0;i<16;i++)b[i]=Math.floor(Math.random()*256);
    b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
    const h=[];for(let i=0;i<16;i++)h.push((b[i]+256).toString(16).slice(1));
    return `${h.slice(0,4).join('')}-${h.slice(4,6).join('')}-${h.slice(6,8).join('')}-${h.slice(8,10).join('')}-${h.slice(10,16).join('')}`;
  }
  function trainingCountsError(successes,attempts,directFaults){
    const values=[successes,attempts,directFaults].map(value=>value==null||value===''?null:Number(value));
    if(values.some(value=>value!==null&&(!Number.isInteger(value)||value<0||value>2147483647))){
      return 'Saisis des nombres entiers positifs ou nuls.';
    }
    const [successCount,attemptCount,faultCount]=values;
    if(faultCount!==null&&attemptCount!==null&&(successCount??0)+faultCount>attemptCount){
      return 'Les réussites et les fautes directes ne peuvent pas dépasser les tentatives.';
    }
    return '';
  }
  kc.utils=Object.freeze({escapeHtml,escapeAttr:escapeHtml,matchYoutubeId,parseMatchVideoTime,formatMatchVideoTime,newUuid,trainingCountsError});
})();
