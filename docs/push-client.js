import {workerOrigin,vapidPublic} from './config.js';
const $=id=>document.getElementById(id);
export function setupPush({getPrefs,t,read,write,ready}) {
  let sub,feedback='',working=false,queue=Promise.resolve(),synced='';
  function platformHint(){
    const ua=navigator.userAgent;
    const apple=/iPhone|iPad|iPod/.test(ua) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
    const os=/OS (\d+)[_.](\d+)/.exec(ua);
    if(apple && os && (+os[1]<16 || (+os[1]===16 && +os[2]<4)))return 'Old';
    if(apple && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches)return 'Install';
    if(!('serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window))return 'Unsupported';
    if(!workerOrigin || !vapidPublic)return 'Setup';
    return '';
  }
  function render(){
    const hint=platformHint();
    $('enable').hidden=!!hint || !!sub;
    $('disable').hidden=$('test').hidden=!!hint || !sub;
    for(const id of ['enable','disable','test'])$(id).disabled=working;
    const msg=hint || feedback || (Notification.permission==='denied'?'Denied':'');
    $('pushHint').textContent=msg?t(msg):'';
  }
  function owner(){
    let secret=read('push-owner');
    if(!secret){
      secret=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
      write('push-owner',secret);
      if(read('push-owner')!==secret)throw Error('storage');
    }
    return secret;
  }
  async function post(path,body){
    const r=await fetch(workerOrigin+path,{method:'POST',credentials:'omit',redirect:'error',
      headers:{'Content-Type':'application/json','Authorization':'Bearer '+owner()},body:JSON.stringify(body)});
    if(!r.ok)throw Error('sync');
  }
  async function sync(){
    if(!sub)return;
    const subscription=sub.toJSON(), prefs=getPrefs();
    const signature=JSON.stringify([subscription.endpoint,prefs]);
    if(signature===synced)return;
    await post('/subscribe',{subscription,...prefs});synced=signature;feedback='';
  }
  function enqueue(task){
    queue=queue.then(async()=>{working=true;render();try{await task();}
      catch{feedback=window.Notification?.permission==='denied'?'Denied':'SyncFail';}
      finally{working=false;render();}});
    return queue;
  }
  $('enable').onclick=()=>{
    // Safari requires the permission request in the original user gesture.
    const permission=Notification.requestPermission();
    enqueue(async()=>{
      if(await permission!=='granted'){feedback='Denied';return;}
      const reg=await ready;
      const key=Uint8Array.from(atob(vapidPublic.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
      owner();sub=await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      await sync();
    });
  };
  $('disable').onclick=()=>enqueue(async()=>{
    await post('/unsubscribe',{endpoint:sub.endpoint});
    await sub.unsubscribe();sub=null;synced='';feedback='';
  });
  $('test').onclick=()=>enqueue(async()=>{await sync();await post('/test',{endpoint:sub.endpoint});feedback='TestSent';});
  if(!platformHint())enqueue(async()=>{sub=await (await ready).pushManager.getSubscription();await sync();});
  render();
  return {render,changed(){if(sub)enqueue(sync);}};
}
