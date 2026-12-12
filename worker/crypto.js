const utf8=new TextEncoder();
export function un64(value){
  if(typeof value!=='string' || !/^[A-Za-z0-9_-]+$/.test(value))throw Error('Invalid base64url');
  return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
}
export function b64(bytes){return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');}
function join(...arrays){const result=new Uint8Array(arrays.reduce((n,a)=>n+a.length,0));let pos=0;
  for(const a of arrays){result.set(a,pos);pos+=a.length;}return result;}
async function hkdf(secret,salt,info,length){
  const ikm=await crypto.subtle.importKey('raw',secret,'HKDF',false,['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},ikm,length*8));
}
export async function encryptPayload(keys,payload){
  const ua=un64(keys.p256dh), auth=un64(keys.auth);
  const remote=await crypto.subtle.importKey('raw',ua,{name:'ECDH',namedCurve:'P-256'},false,[]);
  const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const as=new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey));
  const shared=await crypto.subtle.deriveBits({name:'ECDH',public:remote},pair.privateKey,256);
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const ikm=await hkdf(shared,auth,join(utf8.encode('WebPush: info\0'),ua,as),32);
  const cek=await hkdf(ikm,salt,utf8.encode('Content-Encoding: aes128gcm\0'),16);
  const nonce=await hkdf(ikm,salt,utf8.encode('Content-Encoding: nonce\0'),12);
  const key=await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']);
  const plain=join(utf8.encode(JSON.stringify(payload)),Uint8Array.of(2));
  if(plain.length>3900)throw Error('Payload too large');
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},key,plain);
  return join(salt,Uint8Array.of(0,0,16,0,65),as,new Uint8Array(cipher));
}
export async function authorization(endpoint,env){
  const pub=un64(env.VAPID_PUBLIC),d=env.VAPID_PRIVATE;
  const key=await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',x:b64(pub.slice(1,33)),y:b64(pub.slice(33)),d},{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  const part=x=>b64(utf8.encode(JSON.stringify(x)));
  const unsigned=part({typ:'JWT',alg:'ES256'})+'.'+part({aud:new URL(endpoint).origin,exp:Math.floor(Date.now()/1000)+3600,sub:env.VAPID_SUBJECT});
  const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,utf8.encode(unsigned));
  return 'vapid t='+unsigned+'.'+b64(signature)+', k='+env.VAPID_PUBLIC;
}
export async function sendPush(record,payload,env,ttl){
  const body=await encryptPayload(record.keys,payload);
  const response=await fetch(record.endpoint,{method:'POST',body,redirect:'error',
    headers:{'Content-Type':'application/octet-stream','Content-Encoding':'aes128gcm',Authorization:await authorization(record.endpoint,env),
      TTL:String(ttl),Urgency:'high'}});
  await response.body?.cancel();return response.status;
}
