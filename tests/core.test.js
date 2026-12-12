import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto,createECDH,createDecipheriv,hkdfSync,createPublicKey,verify} from 'node:crypto';
import {regions,parseFeed} from '../docs/sources.js';
import {status} from '../docs/schedule.js';
import worker,{candidate,Device} from '../worker/index.js';
import {encryptPayload,authorization} from '../worker/crypto.js';
if(!globalThis.crypto)Object.defineProperty(globalThis,'crypto',{value:webcrypto});
const date='2026-12-12', time=Date.parse(date+'T11:40:00+02:00');
function model(cells,notice=''){return {issue:'',notice,days:new Map([[date,new Map([['4.1',cells]])]])};}
test('Windows formats and half-hour semantics',()=>{
  assert.equal(regions.length,23);
  const f=parseFeed(regions[0],{regionId:'kyiv-region',fact:{data:{1797026400:{'GPV4.1':{1:'first',2:'msecond'}}}},lastUpdateStatus:{ok:true}});
  assert.deepEqual([...f.days.values()][0].get('4.1').slice(0,4),[2,1,1,3]);
  const koly=regions.find(r=>r.id==='volyn'),doc={id:'volyn',status:'ok',days:[{date,groups:{a:[{from:'04:15',to:'05:00',type:'off'}]}}]};
  assert.deepEqual(parseFeed(koly,doc).days.get(date).get('a').slice(8,10),[3,2]);
  doc.days[0].groups.a[0].to='04:00';assert.throws(()=>parseFeed(koly,doc));
  const half=regions.find(r=>r.id==='chernivtsi');
  assert.deepEqual(parseFeed(half,{region:half.id,days:{[date]:{b:'103'.repeat(16)}}}).days.get(date).get('b').slice(0,3),[1,2,3]);
});
test('cats, emergency exit, transitions and gaps',()=>{
  const cells=Array(48).fill(1),feed=model(cells);
  assert.equal(status(feed,'4.1',time).cat,'happy');
  cells.fill(2,12,26);assert.equal(status(feed,'4.1',time).cat,'sad');
  cells.fill(1,24);assert.equal(status(feed,'4.1',time).cat,'wake');
  cells.fill(1,0,22);cells[24]=0;assert.equal(status(feed,'4.1',time).cat,'sleep');
  assert.equal(status(feed,'4.1',time).transition,null);
  feed.notice='Застосовано екстрені відключення';assert.equal(status(feed,'4.1',time).cat,'cry');
  feed.notice='';assert.equal(status(feed,'4.1',time).cat,'sleep');
  cells[24]=1;assert.equal(candidate(feed,{group:'4.1',minutes:30,region:'kyiv'},time).left,20);
});
test('RFC 8291 decrypts independently and VAPID JWT verifies',async()=>{
  const receiver=createECDH('prime256v1'),pub=receiver.generateKeys(),auth=Buffer.alloc(16,74);
  const body=Buffer.from(await encryptPayload({p256dh:pub.toString('base64url'),auth:auth.toString('base64url')},{body:'Світлячок'}));
  const salt=body.subarray(0,16),as=body.subarray(21,86);
  assert.equal(body.readUInt32BE(16),4096);assert.equal(body[20],65);
  const ikm=hkdfSync('sha256',receiver.computeSecret(as),auth,Buffer.concat([Buffer.from('WebPush: info\0'),pub,as]),32);
  const derive=(s,n)=>Buffer.from(hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: '+s+'\0'),n));
  const dec=createDecipheriv('aes-128-gcm',derive('aes128gcm',16),derive('nonce',12));
  dec.setAuthTag(body.subarray(-16));
  const msg=Buffer.concat([dec.update(body.subarray(86,-16)),dec.final()]);
  assert.equal(msg.at(-1),2);assert.equal(JSON.parse(msg.subarray(0,-1)).body,'Світлячок');
  const authz=await authorization('https://web.push.apple.com/example',{VAPID_PUBLIC:pub.toString('base64url'),VAPID_PRIVATE:receiver.getPrivateKey().toString('base64url'),VAPID_SUBJECT:'mailto:test@example.com'});
  const [h,p,s]=authz.match(/t=([^,]+)/)[1].split('.');
  assert.equal(JSON.parse(Buffer.from(p,'base64url')).aud,'https://web.push.apple.com');
  const key=createPublicKey({key:{kty:'EC',crv:'P-256',x:pub.subarray(1,33).toString('base64url'),y:pub.subarray(33).toString('base64url')},format:'jwk'});
  assert.ok(verify('sha256',Buffer.from(h+'.'+p),{key,dsaEncoding:'ieee-p1363'},Buffer.from(s,'base64url')));
});
test('overlapping emergency cron, end, recurrence and expired endpoint',async()=>{
  const data=new Map(),kv=new Map(),ua=createECDH('prime256v1'),pub=ua.generateKeys().toString('base64url');
  const env={SUBSCRIPTIONS:kv,VAPID_PUBLIC:pub,VAPID_PRIVATE:ua.getPrivateKey().toString('base64url'),VAPID_SUBJECT:'mailto:a@example.com'};
  kv.put=kv.set.bind(kv);
  const d=new Device({storage:{get:k=>structuredClone(data.get(k)),put:(k,v)=>data.set(k,structuredClone(v)),deleteAll:()=>data.clear()}},env);
  const base={endpoint:'https://web.push.apple.com/foo',region:'kyiv',group:'4.1',minutes:30,lang:'uk',owner:'owner',keys:{auth:Buffer.alloc(16).toString('base64url'),p256dh:pub}};
  const req=(path,obj)=>d.fetch(new Request('https://device.internal/'+path,{method:'POST',body:JSON.stringify(obj)}));
  const orig=globalThis.fetch;let calls=0,code=201;globalThis.fetch=async()=>{calls++;return new Response(null,{status:code});};
  try{
    await req('subscribe',base);
    const tick=mode=>req('tick',{...base,event:{mode}});
    await Promise.all([tick('emergency'),tick('emergency')]);assert.equal(calls,1);
    await tick('unknown');await tick('emergency');assert.equal(calls,1);
    await tick('normal');await tick('emergency');assert.equal(calls,2);
    const when=Date.now()+10*60000;
    const change=id=>req('tick',{...base,event:{mode:'normal',id,when,time:'18:00',state:2}});
    await Promise.all([change('A'),change('A')]);assert.equal(calls,3);
    await change('B');await change('A');assert.equal(calls,4);
    assert.equal((await req('unsubscribe',{...base,owner:'other'})).status,403);
    code=410;await req('test',base);assert.equal(kv.size,0);assert.equal(data.size,0);
  }finally{globalThis.fetch=orig;}
});

test('API requires configured origin, owner credential and a supported push endpoint',async()=>{
  const env={PAGES_ORIGIN:'https://family.github.io'};
  const post=(origin,token,endpoint)=>worker.fetch(new Request('https://worker.example/test',{
    method:'POST',headers:{Origin:origin,Authorization:token,'Content-Type':'application/json'},body:JSON.stringify({endpoint})
  }),env);
  assert.equal((await post('https://other.example','','')).status,403);
  assert.equal((await post(env.PAGES_ORIGIN,'','')).status,401);
  assert.equal((await post(env.PAGES_ORIGIN,'Bearer '+'a'.repeat(64),'https://unrelated.example/x')).status,400);
});
