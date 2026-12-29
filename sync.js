/* Encrypted automatic sync through a secret GitHub Gist.
   Per-key merge: every saved key carries the time it last changed, the newest wins, so changes made on both devices are combined.
   window.SYNC_CFG = {app:'aether', include:RegExp|null, exclude:RegExp, idb:[{db,st}], accent:'#hex', name:'Aether'} must be set before this file. */
(function(){
const CFG=window.SYNC_CFG||{app:'app',exclude:/^$/};const APP=CFG.app,KC='__sync_'+APP,KT='__syncT_'+APP,KH='__syncH_'+APP,FILE=APP+'.sync';
const LS=window.localStorage,SP=Storage.prototype,oSet=SP.setItem,oRem=SP.removeItem;
const own=k=>/^__sync/.test(k);
const ok=k=>!own(k)&&!(CFG.exclude&&CFG.exclude.test(k))&&(!CFG.include||CFG.include.test(k));
const jp=(s,d)=>{try{return JSON.parse(s)||d}catch(_){return d}};
let T=jp(LS.getItem(KT),{}),APPLY=0,dirtyT=0;
const cfg=()=>jp(LS.getItem(KC),{}),scfg=o=>oSet.call(LS,KC,JSON.stringify(o)),saveT=()=>oSet.call(LS,KT,JSON.stringify(T));
const devName=()=>/iPad/.test(navigator.userAgent)||(navigator.maxTouchPoints>1&&/Macintosh/.test(navigator.userAgent))?'iPad':/iPhone/.test(navigator.userAgent)?'iPhone':/Mac/.test(navigator.userAgent)?'Mac':/Windows/.test(navigator.userAgent)?'PC':'Device';
/* record when each key changes */
SP.setItem=function(k,v){if(this===LS&&!APPLY&&ok(k)){let old=null;try{old=LS.getItem(k)}catch(_){}oSet.call(this,k,v);if(old!==String(v)){T[k]=Date.now();saveT();soon()}return}return oSet.call(this,k,v)};
SP.removeItem=function(k){if(this===LS&&!APPLY&&ok(k)&&LS.getItem(k)!=null){oRem.call(this,k);T[k]=-Date.now();saveT();soon();return}return oRem.call(this,k)};
function soon(){const c=cfg();if(!c.on)return;clearTimeout(dirtyT);dirtyT=setTimeout(()=>run('auto'),6000)}
/* crypto */
const b64=u8=>{let s='';for(let i=0;i<u8.length;i+=32768)s+=String.fromCharCode.apply(null,u8.subarray(i,i+32768));return btoa(s)};
const ub64=s=>{const b=atob(s),u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u};
let KEY=null,KEYS='';
async function key(pass,salt){const id=pass+'|'+b64(salt);if(KEY&&KEYS===id)return KEY;const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(pass),'PBKDF2',false,['deriveKey']);
  KEY=await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:210000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);KEYS=id;return KEY}
async function gz(u8){try{return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())}catch(_){return null}}
async function gunz(u8){return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())}
async function seal(obj,pass,salt){const raw=new TextEncoder().encode(JSON.stringify(obj)),z=await gz(raw),iv=crypto.getRandomValues(new Uint8Array(12)),k=await key(pass,salt);
  const ct=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},k,z||raw));return{z:z?1:0,iv:b64(iv),d:b64(ct)}}
async function open_(env,pass){const salt=ub64(env.s),k=await key(pass,salt);let u8;try{u8=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:ub64(env.iv)},k,ub64(env.d)))}catch(_){throw new Error('Wrong sync password')}if(env.z)u8=await gunz(u8);return JSON.parse(new TextDecoder().decode(u8))}
/* GitHub gist */
const GH='https://api.github.com';
async function gh(path,o){const c=cfg();const r=await fetch(GH+path,Object.assign({cache:'no-store'},o||{},{headers:Object.assign({'Authorization':'Bearer '+(o&&o.tok||c.tok),'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},o&&o.body?{'Content-Type':'application/json'}:{})}));
  if(r.status===401)throw new Error('GitHub refused the token');if(r.status===403||r.status===429)throw new Error('GitHub says wait a bit ('+r.status+')');if(r.status===404)return null;if(!r.ok)throw new Error('GitHub error '+r.status);return r.json()}
const DESC=APP+' sync \u00b7 encrypted';
async function findGist(tok){for(let p=1;p<=5;p++){const L=await gh('/gists?per_page=100&page='+p,{tok});if(!L||!L.length)break;const g=L.find(x=>x.description===DESC||(x.files&&x.files[FILE+'.meta']));if(g)return g.id;if(L.length<100)break}return ''}
async function readGist(id){const g=await gh('/gists/'+id);if(!g)return null;const F=g.files||{},meta=F[FILE+'.meta'];if(!meta)return null;
  const get=async f=>f.truncated?await (await fetch(f.raw_url,{cache:'no-store'})).text():f.content;
  const m=JSON.parse(await get(meta));let d='';for(let i=0;i<m.n;i++){const f=F[FILE+'.'+i];if(!f)throw new Error('The cloud copy is incomplete');d+=await get(f)}m.d=d;return{env:m,files:Object.keys(F)}}
async function writeGist(id,env,old){const files={},CH=900000,n=Math.ceil(env.d.length/CH)||1;for(let i=0;i<n;i++)files[FILE+'.'+i]={content:env.d.slice(i*CH,(i+1)*CH)};
  const meta=Object.assign({},env,{n});delete meta.d;files[FILE+'.meta']={content:JSON.stringify(meta)};(old||[]).forEach(f=>{if(!(f in files)&&f.startsWith(FILE+'.'))files[f]=null});
  if(!id){const g=await gh('/gists',{method:'POST',body:JSON.stringify({description:DESC,public:false,files})});return g.id}
  await gh('/gists/'+id,{method:'PATCH',body:JSON.stringify({files})});return id}
/* IndexedDB stores (lesson texts...) */
function idbOpen(n){return new Promise((a,b)=>{const q=indexedDB.open(n);q.onsuccess=()=>a(q.result);q.onerror=()=>b(q.error)})}
async function idbAll(db,st){const d=await idbOpen(db);if(![...d.objectStoreNames].includes(st)){d.close();return[]}return new Promise(res=>{const out=[],c=d.transaction(st).objectStore(st).openCursor();c.onsuccess=()=>{const r=c.result;if(!r){d.close();res(out);return}const v=r.value;if(!(v instanceof Blob)&&typeof r.key==='string')out.push([r.key,v]);r.continue()};c.onerror=()=>{d.close();res(out)}})}
async function idbPut(db,st,k,v,del){const d=await idbOpen(db);if(![...d.objectStoreNames].includes(st)){d.close();return}await new Promise(res=>{const t=d.transaction(st,'readwrite'),s=t.objectStore(st);try{del?s.delete(k):(s.keyPath?s.put(v):s.put(v,k))}catch(_){};t.oncomplete=res;t.onerror=res});d.close()}
const hsh=s=>{let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return (h>>>0).toString(36)+s.length};
/* local state: {key:{t,v}} ; deleted keys {t,d:1} */
async function local(){const out={},now=Date.now();
  for(let i=0;i<LS.length;i++){const k=LS.key(i);if(!ok(k))continue;out[k]={t:Math.max(0,T[k]||0),v:LS.getItem(k)}}
  Object.keys(T).forEach(k=>{if(T[k]<0&&!(k in out)&&ok(k))out[k]={t:-T[k],d:1}});
  const H=jp(LS.getItem(KH),{});let ch=0;
  for(const s of (CFG.idb||[])){let L=[];try{L=await idbAll(s.db,s.st)}catch(_){}const seen=new Set();
    for(const [k,v] of L){const K='@'+s.db+'/'+s.st+'/'+k,str=typeof v==='string'?v:JSON.stringify(v),h=hsh(str);seen.add(K);if(!H[K]||H[K][0]!==h){H[K]=[h,H[K]?now:0];ch=1}out[K]={t:H[K][1],v:str,j:typeof v!=='string'?1:0}}
    Object.keys(H).forEach(K=>{if(K.startsWith('@'+s.db+'/'+s.st+'/')&&!seen.has(K)){if(H[K][0]!=='-'){H[K]=['-',now];ch=1}out[K]={t:H[K][1],d:1}}})}
  if(ch)oSet.call(LS,KH,JSON.stringify(H));return out}
async function applyRemote(k,r){if(k[0]==='@'){const m=k.slice(1).split('/'),db=m[0],st=m[1],kk=m.slice(2).join('/');await idbPut(db,st,kk,r.d?null:(r.j?JSON.parse(r.v):r.v),!!r.d);const H=jp(LS.getItem(KH),{});H[k]=[r.d?'-':hsh(r.v),r.t];oSet.call(LS,KH,JSON.stringify(H));return}
  APPLY=1;try{if(r.d)oRem.call(LS,k);else oSet.call(LS,k,r.v)}finally{APPLY=0}T[k]=r.d?-r.t:r.t}
/* one sync round: read cloud, merge both ways, write cloud if needed */
let BUSY=null,status={t:0,msg:''};
async function run(mode,preferRemote){if(BUSY)return BUSY;BUSY=(async()=>{const c=cfg();if(!c.on||!c.tok||!c.pass)return{changed:0};
  try{const L=await local();let R={},old=[],salt=null,from='';
    if(c.gist){const g=await readGist(c.gist);if(g){old=g.files;salt=ub64(g.env.s);const o=await open_(g.env,c.pass);R=o.items||{};from=o.dev||''}}
    if(!salt)salt=crypto.getRandomValues(new Uint8Array(16));
    let changed=0,push=0;const M=Object.assign({},R);
    for(const k of new Set([...Object.keys(L),...Object.keys(R)])){const l=L[k],r=R[k];
      if(!r){push=1;M[k]=l;continue}
      if(!l){if(!r.d){try{await applyRemote(k,r);changed++}catch(_){}}continue}
      const same=(l.d&&r.d)||(!l.d&&!r.d&&l.v===r.v);if(same)continue;
      if(preferRemote==='all'||r.t>l.t||(r.t===l.t&&preferRemote)){try{await applyRemote(k,r);changed++}catch(_){}}else{M[k]=l;push=1}}
    saveT();
    if(push||!c.gist){const env=await seal({app:APP,dev:c.dev,at:Date.now(),items:M},c.pass,salt);env.s=b64(salt);env.v=1;env.at=Date.now();env.dev=c.dev;const id=await writeGist(c.gist,env,old);if(id!==c.gist){const n=cfg();n.gist=id;scfg(n)}}
    const n=cfg();n.last=Date.now();n.from=from;n.err='';scfg(n);status={t:Date.now(),msg:''};
    if(changed&&mode!=='setup')onChanged(changed,from,mode);return{changed}}
  catch(e){const n=cfg();n.err=String(e.message||e);scfg(n);status={t:Date.now(),msg:n.err};if(mode==='manual'||mode==='setup')throw e;return{changed:0,err:n.err}}})();
  try{return await BUSY}finally{BUSY=null}}
function onChanged(n,from,mode){if(CFG.onChanged){try{CFG.onChanged(n,from,mode)}catch(_){}return}
  const fresh=Date.now()-(window.__syncBoot||0)<20000;if(fresh&&!sessionStorage.getItem('__syncReload')){sessionStorage.setItem('__syncReload','1');setTimeout(()=>sessionStorage.removeItem('__syncReload'),15000);location.reload();return}
  pill('Updated from '+(from||'your other device')+' \u00b7 Reload',()=>location.reload())}
function pill(t,fn){document.querySelectorAll('.sy-pill').forEach(x=>x.remove());const b=document.createElement('button');b.className='sy-pill';b.textContent=t;b.onclick=()=>{b.remove();fn()};document.body.appendChild(b);setTimeout(()=>b.remove(),20000)}
/* triggers */
window.__syncBoot=Date.now();
setTimeout(()=>{if(cfg().on)run('boot')},1500);
document.addEventListener('visibilitychange',()=>{if(!cfg().on)return;if(document.hidden){clearTimeout(dirtyT);run('hide')}else setTimeout(()=>run('show'),800)});
setInterval(()=>{if(cfg().on&&!document.hidden)run('tick')},150000);
/* ---------- sheet ---------- */
const css=`.sy-ov{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.55);display:flex;align-items:flex-end;justify-content:center;opacity:0;transition:opacity .25s;font-family:-apple-system,BlinkMacSystemFont,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.sy-ov.on{opacity:1}.sy-b{width:100%;max-width:520px;max-height:92vh;overflow-y:auto;background:linear-gradient(180deg,#1c1c20,#0e0e11);border-radius:32px 32px 0 0;padding:10px 20px calc(env(safe-area-inset-bottom) + 24px);color:#fff;transform:translateY(40px);transition:transform .35s cubic-bezier(.2,.9,.2,1);box-shadow:inset 0 1px 0 rgba(255,255,255,.12)}
@media(min-width:600px){.sy-ov{align-items:center}.sy-b{border-radius:32px}}
.sy-ov.on .sy-b{transform:none}.sy-g{width:38px;height:5px;border-radius:3px;background:rgba(255,255,255,.22);margin:0 auto 18px}
.sy-h{display:flex;align-items:center;gap:14px;margin-bottom:18px}.sy-i{width:52px;height:52px;border-radius:17px;display:grid;place-items:center;background:linear-gradient(150deg,var(--a),color-mix(in srgb,var(--a) 35%,#000));flex:none}.sy-i svg{width:28px;height:28px;fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.sy-h b{display:block;font-size:24px;font-weight:800;letter-spacing:-.025em}.sy-h small{font-size:14px;color:rgba(255,255,255,.6)}
.sy-st{display:flex;gap:12px;align-items:flex-start;margin:0 0 14px}.sy-st>i{width:26px;height:26px;border-radius:50%;flex:none;display:grid;place-items:center;font-style:normal;font-weight:800;font-size:13px;background:var(--a);color:#000}
.sy-st>div{flex:1;min-width:0}.sy-st b{display:block;font-size:16px;font-weight:700;margin-bottom:6px}.sy-st small{display:block;font-size:13px;color:rgba(255,255,255,.55);margin-top:6px;line-height:1.35}
.sy-in{width:100%;height:48px;border-radius:15px;border:0;background:rgba(255,255,255,.08);box-shadow:inset 0 0 0 1px rgba(255,255,255,.1);color:#fff;font:600 16px/1 -apple-system,system-ui,sans-serif;padding:0 14px;outline:0;box-sizing:border-box}
.sy-in:focus{box-shadow:inset 0 0 0 1.5px var(--a)}
.sy-bt{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;height:52px;border-radius:999px;border:0;font:700 16px/1 -apple-system,system-ui,sans-serif;background:rgba(255,255,255,.08);color:#fff;box-shadow:inset 0 0 0 1px rgba(255,255,255,.1);margin-top:8px;cursor:pointer;text-decoration:none;box-sizing:border-box}
.sy-bt.p{background:var(--a);color:#000;box-shadow:0 14px 30px -14px var(--a)}.sy-bt.r{color:#ff6961;background:rgba(255,69,58,.1)}.sy-bt:disabled{opacity:.5}
.sy-card{padding:16px;border-radius:22px;background:rgba(255,255,255,.06);box-shadow:inset 0 0 0 1px rgba(255,255,255,.09);margin-bottom:10px}
.sy-row{display:flex;justify-content:space-between;align-items:center;padding:6px 0;font-size:15px}.sy-row span{color:rgba(255,255,255,.6)}.sy-row b{font-weight:700}
.sy-dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#30d158;margin-right:7px;box-shadow:0 0 10px #30d158}.sy-dot.e{background:#ff453a;box-shadow:0 0 10px #ff453a}
.sy-e{color:#ff6961;font-size:14px;margin:10px 2px 0;min-height:1em}.sy-n{font-size:13px;color:rgba(255,255,255,.5);margin:14px 2px 0;line-height:1.4}
.sy-pill{position:fixed;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top) + 10px);z-index:2147482000;padding:12px 18px;border-radius:999px;border:0;background:rgba(30,30,34,.9);color:#fff;font:700 14px/1 -apple-system,system-ui,sans-serif;box-shadow:inset 0 0 0 1px rgba(255,255,255,.16),0 12px 30px rgba(0,0,0,.5);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px)}`;
let st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
const E=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ago=t=>{if(!t)return 'Never';const s=(Date.now()-t)/1000;return s<60?'Just now':s<3600?Math.round(s/60)+' min ago':s<86400?Math.round(s/3600)+' h ago':new Date(t).toLocaleDateString([], {day:'numeric',month:'short'})};
const ICO='<svg viewBox="0 0 24 24"><path d="M7 18a5 5 0 0 1-.6-10A7 7 0 0 1 20 9.5a4.5 4.5 0 0 1-1 8.5H7z"/><path d="m9.5 13 2 2 3.5-4"/></svg>';
function sheet(){document.querySelectorAll('.sy-ov').forEach(x=>x.remove());const ov=document.createElement('div');ov.className='sy-ov';ov.style.setProperty('--a',CFG.accent||'#30d158');
  const c=cfg(),name=CFG.name||APP,tokUrl='https://github.com/settings/tokens/new?scopes=gist&description='+encodeURIComponent((CFG.name||APP)+' sync');
  const head='<div class="sy-g"></div><div class="sy-h"><span class="sy-i">'+ICO+'</span><div><b>Sync</b><small>Your devices stay the same, automatically</small></div></div>';
  if(c.on){ov.innerHTML='<div class="sy-b">'+head+'<div class="sy-card"><div class="sy-row"><span>Status</span><b><i class="sy-dot'+(c.err?' e':'')+'"></i>'+(c.err?'Problem':'On')+'</b></div><div class="sy-row"><span>Last sync</span><b>'+ago(c.last)+'</b></div><div class="sy-row"><span>This device</span><b>'+E(c.dev)+'</b></div>'+(c.from&&c.from!==c.dev?'<div class="sy-row"><span>Other device</span><b>'+E(c.from)+'</b></div>':'')+'</div>'+(c.err?'<div class="sy-e">'+E(c.err)+'</div>':'')+
    '<button class="sy-bt p" id="sy-now">Sync now</button><button class="sy-bt r" id="sy-off">Turn off on this device</button><div class="sy-n">Encrypted with your sync password before it leaves '+E(name)+'. PDFs and photos stay on each device.</div></div>'}
  else ov.innerHTML='<div class="sy-b">'+head+
    '<div class="sy-st"><i>1</i><div><b>Get a GitHub key</b><a class="sy-bt" href="'+tokUrl+'" target="_blank" rel="noopener">Open GitHub</a><small>Sign in or create a free account. Set Expiration to No expiration, tap Generate token, then copy it.</small></div></div>'+
    '<div class="sy-st"><i>2</i><div><b>Paste the key</b><input class="sy-in" id="sy-tok" placeholder="ghp_\u2026" autocapitalize="off" autocorrect="off" spellcheck="false" value="'+E(c.tok||localStorage.getItem('__sync_tok_shared')||'')+'"></div></div>'+
    '<div class="sy-st"><i>3</i><div><b>Choose a sync password</b><input class="sy-in" id="sy-pw" type="password" placeholder="Same on every device" autocomplete="new-password"><small>It locks your data. Use the same one on your iPhone and iPad. It can\u2019t be recovered.</small></div></div>'+
    '<button class="sy-bt p" id="sy-go">Turn on sync</button><div class="sy-e" id="sy-err"></div><div class="sy-n">Turn it on first on the device with your up-to-date data. On the next device, its data is combined with the cloud copy.</div></div>';
  document.body.appendChild(ov);requestAnimationFrame(()=>ov.classList.add('on'));
  const close=()=>{ov.classList.remove('on');setTimeout(()=>ov.remove(),250)};ov.addEventListener('click',e=>{if(e.target===ov)close()});
  const $=id=>ov.querySelector('#'+id);
  if($('sy-now'))$('sy-now').onclick=async()=>{const b=$('sy-now');b.disabled=true;b.textContent='Syncing\u2026';try{const r=await run('manual');b.textContent=r.changed?r.changed+' updated':'Up to date';if(r.changed)setTimeout(()=>location.reload(),700);else setTimeout(sheet,900)}catch(e){sheet()}};
  if($('sy-off'))$('sy-off').onclick=()=>{if(!confirm('Turn off sync on this device? The cloud copy and your data here stay.'))return;const n=cfg();n.on=0;scfg(n);sheet()};
  if($('sy-go'))$('sy-go').onclick=async()=>{const tok=$('sy-tok').value.trim(),pw=$('sy-pw').value,er=$('sy-err'),b=$('sy-go');er.textContent='';
    if(!tok){er.textContent='Paste the GitHub key first';return}if(pw.length<6){er.textContent='Use at least 6 characters for the password';return}
    b.disabled=true;b.textContent='Checking the key\u2026';
    try{const u=await gh('/user',{tok});if(!u)throw new Error('GitHub refused the token');b.textContent='Looking for your data\u2026';const id=await findGist(tok);
      const n=cfg();Object.assign(n,{on:1,tok,pass:pw,gist:id,dev:n.dev||devName(),err:''});scfg(n);try{oSet.call(LS,'__sync_tok_shared',tok)}catch(_){}
      b.textContent=id?'Combining with the cloud\u2026':'Sending your data\u2026';
      const r=await run('setup',id?'all':true);if(CFG.afterSetup)try{CFG.afterSetup()}catch(_){}
      b.textContent=r.changed?'Done \u00b7 '+r.changed+' updated':'Done';setTimeout(()=>{if(r.changed)location.reload();else sheet()},800)}
    catch(e){const n=cfg();n.on=0;scfg(n);b.disabled=false;b.textContent='Turn on sync';er.textContent=e.message||String(e)}}}
window.SYNC=Object.assign(window.SYNC||{},{sheet,run,push:()=>run('manual'),pull:()=>run('manual'),status:()=>Object.assign({},cfg(),{tok:undefined,pass:undefined})});
})();
