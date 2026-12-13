import {regions,parseFeed,kyiv,clock} from './sources.js';
import {words,translate} from './i18n.js';
import {status,slots,blocks,shift,slotKeys} from './schedule.js';
import {themes,pets,petId,petName,petAsset,themeId,sceneMode,resolveTheme,applyTheme,themeCarousel,isNight} from './themes.js';
import {setupPush} from './push-client.js';
const $=id=>document.getElementById(id);
const prefix='svitlyachok:'+new URL('.',import.meta.url).pathname+':';
function read(k){try{return JSON.parse(localStorage.getItem(prefix+k));}catch{return null;}}
function write(k,v){try{localStorage.setItem(prefix+k,JSON.stringify(v));}catch{$('storage').hidden=false;}}
const prefs=Object.assign({region:regions[0].id,lang:/^uk(?:-|$)/i.test(navigator.language)?'uk':'en',unlocked:false,
  groups:{},motion:true,minutes:30,checks:[],theme:'auto',scene:'auto',pet:'cat'},read('preferences'));
prefs.theme=themeId(prefs.theme);prefs.scene=sceneMode(prefs.scene);prefs.pet=petId(prefs.pet);
if(!regions.some(r=>r.id===prefs.region))prefs.region=regions[0].id;
if(!['uk','en',...(prefs.unlocked?['ru']:[])].includes(prefs.lang))prefs.lang='en';
const save=()=>write('preferences',prefs), t=(k,...args)=>translate(prefs.lang,k,...args);
const region=()=>regions.find(r=>r.id===prefs.region);
let feed,issue='',notice='',cacheTime=0,cached=false,request,nextLoad=0,day=0,selected=null,catKey, taps=[];
const group=()=>feed?.groups.includes(prefs.groups[prefs.region])?prefs.groups[prefs.region]:feed?.groups[0] || '';
function getPrefs(){return {region:prefs.region,group:feed?group():prefs.groups[prefs.region] || '',minutes:prefs.minutes,lang:prefs.lang};}
const ready='serviceWorker' in navigator?navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready):Promise.reject();
ready.catch(()=>{$('storage').hidden=false;});
const push=setupPush({getPrefs,t,read,write,ready});
function load(){
  feed=null;issue='';notice='';cached=false;cacheTime=0;
  const v=read('feed:'+prefs.region);
  if(v)try{feed=parseFeed(region(),v.raw);cacheTime=v.time;cached=true;issue=feed.issue;notice=feed.notice;}catch{issue='InvalidFeed';}
}
async function refresh(){
  if(request)return;
  const src=region(),ctrl=new AbortController();request=ctrl;render();
  const timer=setTimeout(()=>ctrl.abort(),12000);
  try{
    const r=await fetch(src.url,{signal:ctrl.signal,cache:'no-store',credentials:'omit',redirect:'error'});
    if(!r.ok)throw Error('NoSource');
    const text=await r.text();let raw,data;
    try{if(text.length>4000000)throw Error();raw=JSON.parse(text);data=parseFeed(src,raw);}catch{throw Error('InvalidFeed');}
    if(request!==ctrl)return;
    issue=data.issue || (data.days.size?'':'NoPublished');notice=data.notice;
    const failed=issue && issue!=='Regime';
    if(!failed || !feed){
      feed=data;
      if(!failed || [...data.days.values()].some(row=>[...row.values()].some(c=>c.some(Boolean)))){
        cacheTime=Date.now();write('feed:'+src.id,{raw,time:cacheTime});
      }
    }
    cached=!!failed && !!cacheTime;
    if(!failed && group()) {prefs.groups[src.id]=group();save();}
    push.changed();
  }catch(e){if(request!==ctrl)return;issue=e.message==='InvalidFeed'?'InvalidFeed':'NoSource';cached=!!cacheTime;}
  finally{clearTimeout(timer);if(request===ctrl){request=null;nextLoad=Date.now()+(issue?60000:300000);render();}}
}
function options(id,items,current){
  const el=$(id),sig=JSON.stringify(items);
  if(el.dataset.options!==sig){el.replaceChildren(...items.map(([v,s])=>new Option(s,v)));el.dataset.options=sig;}
  el.value=current;
}
function controls(){
  const q=$('search').value.trim().toLowerCase();
  const matches=regions.filter(r=>[r.id,...words[r.key]].some(n=>n.toLowerCase().includes(q)));
  const list=matches.map(r=>[r.id,t(r.key)]), found=matches.includes(region());
  if(!found)list.unshift(['',t(matches.length?'Region':'SearchEmpty')]);
  options('region',list,found?prefs.region:'');if(!found)$('region').options[0].disabled=true;
  const groups=feed?.groups || [];$('groupWrap').hidden=!groups.length;options('group',groups.map(g=>[g,g]),group());
  options('language',[['en',t('English')],['uk',t('Ukrainian')],...(prefs.unlocked?[['ru',t('Russian')]]:[])],prefs.lang);
  options('lead',[5,10,15,30,45,60,90,120].map(n=>[String(n),t('Min',n)]),String(prefs.minutes));
  options('pet',pets.map(p=>[p,t(petName(p))]),prefs.pet);
  options('scene',[['auto',t('ThemeAuto')],['day',t('ThemeDay')],['night',t('ThemeNight')]],prefs.scene);
  const dark=isNight(new Date()),theme=resolveTheme(prefs.theme,prefs.scene,dark);
  applyTheme(theme);themeCarousel($('themeCarousel'),prefs.theme,resolveTheme('auto',prefs.scene,dark),t,id=>{prefs.theme=id;save();render();});
  $('motion').checked=prefs.motion;document.body.classList.toggle('motion',prefs.motion);
}
function labels(){
  document.documentElement.lang=prefs.lang;document.title=t('Name');
  document.querySelectorAll('[data-t]').forEach(el=>el.textContent=t(el.dataset.t));
  document.querySelectorAll('[data-label]').forEach(el=>el.setAttribute('aria-label',t(el.dataset.label)));
  push.render();
}
function cat(key){
  const signature=prefs.pet+':'+key;if(catKey===signature)return;catKey=signature;
  const el=$('animal');el.dataset.cat=key || '';el.querySelector('.shape').hidden=false;
  const old=$('art'),img=new Image();img.id='art';img.hidden=true;img.alt='';old.replaceWith(img);
  if(key){img.onload=()=>{if(img===$('art')){img.hidden=false;el.querySelector('.shape').hidden=true;}};img.src='./'+petAsset(prefs.pet,key);}
}
const flies=Array.from({length:48},()=>document.createElement('i'));$('flies').append(...flies);
function render(){
  const now=kyiv(Date.now()), ev=status(feed,group(),Date.now(),issue || (!feed && request?'Loading':''));
  $('wall').textContent=clock(now.minutes);$('refresh').disabled=!!request;controls();cat(ev.cat);
  $('status').textContent=t(ev.title);$('caption').textContent=ev.cat?t(({cry:'PetCry',wake:'PetWake',sleep:'PetSleep',sad:'PetSad',happy:'PetHappy'})[ev.cat],t(petName(prefs.pet))):'';
  const e=ev.transition;let countdown='';
  if(e){
    const left=e.left>=60?t('CountdownHM',Math.floor(e.left/60),e.left%60):t('CountdownM',e.left);
    const at=t(e.date===now.date?'AtToday':'AtTomorrow',e.time);
    countdown=e.state===3?t('NextPossible',at)+' · '+left:t(e.state===1?'PetUp':'PetRest',left,t(petName(prefs.pet)))+' · '+at;
  }
  $('count').textContent=countdown;
  const date=shift(now.date,day),row=slots(feed,date,group());
  $('location').textContent=t(region().key)+(group()?' · '+t('Group')+' '+group():'')+' · '+date;
  flies.forEach((f,i)=>{f.dataset.s=row[i];f.classList.toggle('pick',i===selected);});
  $('marker').hidden=!!day;$('marker').style.left=(now.minutes/1440*100)+'%';
  const i=selected??(day?0:Math.floor(now.minutes/30)),description=clock(i*30)+'–'+clock(i*30+30)+' · '+t(slotKeys[row[i]]);
  $('track').setAttribute('aria-valuenow',i);$('track').setAttribute('aria-valuetext',description);
  $('picked').textContent=selected===null?'':description;
  $('today').setAttribute('aria-pressed',!day);$('tomorrow').setAttribute('aria-pressed',!!day);
  const details=blocks(row).filter(b=>b.state!==1);$('intervals').replaceChildren();
  if(!details.length || row.every(n=>!n))$('intervals').textContent=t(details.length?'NoPublished':'NoOutages');
  else for(const b of details){const p=document.createElement('p'),s=document.createElement('span');s.textContent=t(slotKeys[b.state]);p.append(b.range,s);$('intervals').append(p);}
  $('stamp').textContent=[t('KyivTime'),cached && cacheTime?t('Cache',kyiv(cacheTime).stamp):feed?.stamp?t('Published',feed.stamp):''].filter(Boolean).join(' · ');
  $('note').hidden=!notice;$('notice').textContent=notice;
}
for(let n=0;n<4;n++){
  const label=document.createElement('label'),check=document.createElement('input'),span=document.createElement('span');
  label.className='check';check.type='checkbox';check.checked=!!prefs.checks[n];span.dataset.t='Pack'+(n+1);
  check.onchange=()=>{prefs.checks[n]=check.checked;save();};label.append(check,span);$('checks').append(label);
}
function page(key){
  for(const id of ['home','pack','settings'])$(id).hidden=id!==key;
  document.querySelectorAll('[data-page]').forEach(b=>b.setAttribute('aria-current',b.dataset.page===key?'page':'false'));
  window.scrollTo(0,0);push.render();
}
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>page(b.dataset.page));
$('unlock').onclick=()=>{const n=performance.now();taps=taps.filter(v=>n-v<=3000);taps.push(n);
  if(taps.length===7){prefs.unlocked=true;taps=[];save();controls();}};
document.addEventListener('click',e=>{if(e.target!==$('unlock'))taps=[];},true);
$('region').onchange=e=>{if(!e.target.value)return;request?.abort();request=null;prefs.region=e.target.value;save();selected=null;
  $('search').value='';load();push.changed();refresh();};
$('search').oninput=controls;
$('group').onchange=e=>{prefs.groups[prefs.region]=e.target.value;save();selected=null;push.changed();render();};
$('language').onchange=e=>{prefs.lang=e.target.value;save();labels();push.changed();render();};
$('lead').onchange=e=>{prefs.minutes=Number(e.target.value);save();push.changed();};
$('pet').onchange=e=>{prefs.pet=petId(e.target.value);save();render();};
$('scene').onchange=e=>{prefs.scene=sceneMode(e.target.value);save();render();};
$('motion').onchange=e=>{prefs.motion=e.target.checked;save();render();};
$('today').onclick=()=>{day=0;selected=null;render();};$('tomorrow').onclick=()=>{day=1;selected=null;render();};
$('track').onclick=e=>{const box=$('track').getBoundingClientRect();selected=Math.max(0,Math.min(47,Math.floor((e.clientX-box.left)*48/box.width)));render();};
$('track').onkeydown=e=>{const idx=Number($('track').getAttribute('aria-valuenow')), keys={ArrowLeft:idx-1,ArrowRight:idx+1,Home:0,End:47};
  if(Object.hasOwn(keys,e.key)){e.preventDefault();selected=Math.min(47,Math.max(0,keys[e.key]));render();}};
$('refresh').onclick=refresh;
$('share').onclick=async()=>{
  const date=kyiv(Date.now()).date,row=slots(feed,date,group()), nonOn=blocks(row).filter(b=>b.state!==1);
  const parts=nonOn.map(b=>b.range+' '+t(({0:'Unknown',2:'ShareOff',3:'ShareMaybe'})[b.state]));
  const event=status(feed,group(),Date.now(),issue);
  let text=t('ShareLight',row.every(n=>!n)?t('NoPublished'):parts.join(', ') || t('NoOutages'));
  if(event.title==='Regime')text=t('ShareLight',t('Regime'));
  else if(issue || cached)text+=' · '+[issue?t(issue):'',cacheTime?t('Cache',kyiv(cacheTime).stamp):''].filter(Boolean).join(' · ');
  $('copyText').hidden=true;
  try{await navigator.clipboard.writeText(text);$('feedback').textContent=t('Copied');}
  catch{$('copyText').hidden=false;$('copyText').value=text;$('copyText').select();$('feedback').textContent=t('CopyManually');}
};
function tick(){if(!document.hidden){if(Date.now()>=nextLoad && !request)refresh();else render();}}
window.addEventListener('online',()=>{push.changed();refresh();});document.addEventListener('visibilitychange',tick);
load();save();labels();page('home');render();refresh();setInterval(tick,15000);
