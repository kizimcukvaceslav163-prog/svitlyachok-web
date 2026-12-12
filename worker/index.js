import {regions,parseFeed} from '../docs/sources.js';
import {status} from '../docs/schedule.js';
import {translate} from '../docs/i18n.js';
import {b64,un64,sendPush} from './crypto.js';

const encoder=new TextEncoder();
const ok=(code=204)=>new Response(null,{status:code});
const digest=async text=>b64(await crypto.subtle.digest('SHA-256',encoder.encode(text)));
function endpointOK(raw){
  try{const u=new URL(raw);
    const allowed=u.hostname==='web.push.apple.com' || u.hostname.endsWith('.push.apple.com') ||
      u.hostname==='fcm.googleapis.com' || u.hostname==='updates.push.services.mozilla.com';
    return allowed && u.protocol==='https:' && !u.username && !u.password && !u.port && !u.hash &&
      u.pathname.length>1 && raw===u.href && encoder.encode(raw).length<=512;
  }catch{return false;}
}
function validPrefs(p){return regions.some(r=>r.id===p.region) && typeof p.group==='string' && p.group.length<=100 &&
  [5,10,15,30,45,60,90,120].includes(p.minutes) && ['uk','en','ru'].includes(p.lang);}
async function validKeys(keys){
  try{const pub=un64(keys.p256dh);if(un64(keys.auth).length!==16 || pub.length!==65 || pub[0]!==4)return false;
    await crypto.subtle.importKey('raw',pub,{name:'ECDH',namedCurve:'P-256'},false,[]);return true;
  }catch{return false;}
}
function call(env,endpoint,path,data){
  const id=env.DEVICES.idFromName(endpoint);
  return env.DEVICES.get(id).fetch('https://device.internal/'+path,{method:'POST',body:JSON.stringify(data)});
}
async function api(req,env){
  const origin=req.headers.get('Origin');
  if(origin!==env.PAGES_ORIGIN)return ok(403);
  const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS',
    'Access-Control-Allow-Headers':'Authorization, Content-Type',Vary:'Origin','Cache-Control':'no-store'};
  const reply=code=>new Response(null,{status:code,headers:cors});
  const path=new URL(req.url).pathname.slice(1);
  if(!['subscribe','unsubscribe','test'].includes(path))return reply(404);
  if(req.method==='OPTIONS')return reply(204);
  if(req.method!=='POST')return reply(405);
  const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('Authorization') || '');
  if(!token)return reply(401);
  if(!req.headers.get('Content-Type')?.startsWith('application/json'))return reply(415);
  let body;
  try{
    const reader=req.body.getReader();let size=0,chunks=[];
    for(;;){const {value,done}=await reader.read();if(done)break;
      size+=value.length;if(size>8192){await reader.cancel();return reply(413);}chunks.push(value);}
    body=JSON.parse(await new Blob(chunks).text());
  }catch{return reply(400);}
  const endpoint=path==='subscribe'?body?.subscription?.endpoint:body?.endpoint;
  if(!endpointOK(endpoint))return reply(400);
  const data={endpoint,owner:await digest(token[1])};
  if(path==='subscribe'){
    if(!validPrefs(body) || !await validKeys(body.subscription.keys))return reply(400);
    const {region,group,minutes,lang}=body;
    Object.assign(data,{region,group,minutes,lang,keys:{auth:body.subscription.keys.auth,p256dh:body.subscription.keys.p256dh}});
  }
  try{return reply((await call(env,endpoint,path,data)).status);}catch{return reply(503);}
}
export function candidate(feed,record,now){
  const ev=status(feed,record.group,now);
  if(ev.title==='Regime')return {mode:'emergency'};
  if(feed.issue)return {mode:'unknown'};
  const e=ev.transition;
  if(!e || ![1,2].includes(e.state) || e.left>record.minutes)return {mode:'normal'};
  return {mode:'normal',id:[record.region,record.group,e.when,e.state].join('|'),...e};
}
async function cron(env){
  const feeds=new Map();
  async function source(region){
    const src=regions.find(r=>r.id===region);if(!src)return;
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),12000);
    try{
      const r=await fetch(src.url,{redirect:'error',signal:ctrl.signal});if(!r.ok)return;
      const text=await r.text();if(text.length<=4000000)return parseFeed(src,JSON.parse(text));
    }finally{clearTimeout(timer);}
  }
  let cursor;
  do{
    const batch=await env.SUBSCRIPTIONS.list({cursor,limit:100});
    for(const {name:endpoint} of batch.keys){
      try{
        const rec=await env.SUBSCRIPTIONS.get(endpoint,'json');if(!rec)continue;
        if(!feeds.has(rec.region))feeds.set(rec.region,source(rec.region).catch(()=>null));
        const feed=await feeds.get(rec.region);if(!feed)continue;
        const event=candidate(feed,rec,Date.now());
        const r=await call(env,endpoint,'tick',{region:rec.region,group:rec.group,minutes:rec.minutes,event});
        if(r.status>=500)console.warn('Temporary push delivery failure',r.status);
      }catch{console.warn('Subscription check failed');}
    }
    cursor=batch.list_complete?undefined:batch.cursor;
  }while(cursor);
}
export default {fetch:api,scheduled(_event,env,ctx){ctx.waitUntil(cron(env));}};

// One serial queue per endpoint prevents overlapping cron runs and settings updates
// from acting on the same stale KV value. KV remains the enumerable subscription store.
export class Device {
  constructor(state,env){this.store=state.storage;this.env=env;this.tail=Promise.resolve();}
  fetch(request){
    const run=this.tail.then(()=>this.handle(request));
    this.tail=run.catch(()=>{});return run;
  }
  async persist(record){
    await this.store.put('record',record);
    await this.env.SUBSCRIPTIONS.put(record.endpoint,JSON.stringify(record));
  }
  async remove(record){await this.env.SUBSCRIPTIONS.delete(record.endpoint);await this.store.deleteAll();}
  async handle(req){
    const path=new URL(req.url).pathname.slice(1),p=await req.json();
    let r=await this.store.get('record');
    if(path!=='tick' && r && r.owner!==p.owner)return ok(403);
    if(path==='subscribe'){
      if(!r || r.region!==p.region)r={last:'',emergency:false,lastTest:0};
      await this.persist({...r,...p});return ok();
    }
    if(!r)return ok(path==='unsubscribe'?204:404);
    if(path==='unsubscribe'){await this.remove(r);return ok();}
    const t=(k,...args)=>translate(r.lang,k,...args);
    let body,tag,ttl=300;
    if(path==='test'){
      if(Date.now()-(r.lastTest || 0)<30000)return ok(429);
      body=t('TestBody');tag='svitlyachok-test';
    }else if(path==='tick'){
      if(p.region!==r.region || p.group!==r.group || p.minutes!==r.minutes || p.event.mode==='unknown')return ok();
      const e=p.event;
      if(e.mode==='emergency'){
        if(r.emergency)return ok();
        body=t('PushEmergency');tag='svitlyachok-emergency';
      }else{
        if(r.emergency){r.emergency=false;await this.persist(r);}
        if(!e.id || e.id===r.last || (r.sent || []).some(item=>item.id===e.id))return ok();
        ttl=Math.min(300,Math.floor((e.when-Date.now())/1000));if(ttl<=0)return ok();
        body=e.state===1?t('PushOn',e.time):t('PushOff',Math.ceil((e.when-Date.now())/60000),e.time);
        tag='svitlyachok-'+await digest(e.id);
      }
    }else return ok(404);
    const code=await sendPush(r,{title:t('Name'),body,tag},this.env,ttl);
    if(code===404 || code===410){await this.remove(r);return ok(410);}
    if(code<200 || code>=300)return ok(503);
    if(path==='test')r.lastTest=Date.now();
    else if(p.event.mode==='emergency')r.emergency=true;
    else {
      r.last=p.event.id;
      r.sent=[...(r.sent || []).filter(item=>item.until>Date.now()),{id:p.event.id,until:p.event.when+86400000}];
    }
    await this.persist(r);return ok();
  }
}
