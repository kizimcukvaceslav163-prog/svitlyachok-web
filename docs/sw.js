const prefix='firefly:'+self.registration.scope+'|',version=prefix+'3';
const cats=['cat','dog','bear','mouse','penguin','fox','owl','jerboa'].flatMap(p=>['sleep','wake','happy','sad','cry'].map(name=>'assets/pets/'+p+'/'+name+'.png'));
const shell=['index.html','styles.css','app.js','themes.js','sources.js','schedule.js','push-client.js','config.js','i18n.js','manifest.webmanifest','icons/180.png','icons/192.png','icons/512.png',...cats];
const url=path=>new URL(path,self.registration.scope).href, files=new Set(shell.map(url));
self.addEventListener('install',event=>event.waitUntil(caches.open(version).then(c=>c.addAll(shell.map(f=>new Request(url(f),{cache:'reload'}))))));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith(prefix) && key!==version)await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const r=event.request;if(r.method!=='GET')return;
  const u=new URL(r.url),entry=r.mode==='navigate' && [url('./'),url('index.html')].includes(u.origin+u.pathname);
  if(!entry && !files.has(r.url))return;
  event.respondWith((async()=>{
    const cache=await caches.open(version),key=entry?url('index.html'):r.url,hit=await cache.match(key);
    if(hit)return hit;
    return fetch(r);
  })());
});
self.addEventListener('push',event=>event.waitUntil((async()=>{
  const p=event.data?.json() || {};
  await self.registration.showNotification(p.title || 'Світлячок',{body:p.body || '',tag:p.tag,icon:url('icons/192.png')});
})()));
self.addEventListener('notificationclick',event=>event.waitUntil((async()=>{
  event.notification.close();
  for(const c of await clients.matchAll({type:'window',includeUncontrolled:true}))if(c.url.startsWith(self.registration.scope))return c.focus();
  return clients.openWindow(self.registration.scope);
})()));
