/* Amoret private backups v1. No automatic restores or chat writes. */
(function () {
  'use strict';
  if (window.AmoretBackup) return;
  const SITE = 'ashveil'; // Repository identity, independent of URL or WebView base path.
  const NAME = SITE === 'ashveil' ? 'Ashveil' : 'Acheron';
  const BASE = 'https://rosjyifyitywdwolxlso.supabase.co';
  const APIKEY = 'sb_publishable_dYHgX-kmIQckkV9SGmgCPw_oonYEXQW';
  const BUCKET = 'amoret-backups';
  const DAY = 86400000, MAX = 45 * 1024 * 1024, KEEP = 5;
  const enc = new TextEncoder(), dec = new TextDecoder();
  let busy = false, started = false, adapter = null, panel = null, statusEl = null;
  let current = null;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function notice(s) { if (statusEl) statusEl.textContent = s; }
  function readable(e) { return String(e && e.message || e).slice(0,240); }
  async function store(mode, value) {
    const db = await new Promise((resolve,reject) => {
      const req = indexedDB.open('amoret-private-backup-v1',1);
      req.onupgradeneeded = () => req.result.createObjectStore('config');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(new Error('无法打开本地备份配置'));
      req.onblocked = () => reject(new Error('请关闭其他正在更新备份的页面'));
    });
    try {
      return await new Promise((resolve,reject) => {
        const tx = db.transaction('config',mode === 'get' ? 'readonly' : 'readwrite');
        const os = tx.objectStore('config');
        const r = mode === 'get' ? os.get(SITE) : mode === 'delete' ? os.delete(SITE) : os.put(value,SITE);
        tx.oncomplete = () => resolve(r.result);
        tx.onerror = tx.onabort = () => reject(new Error('无法保存本地加密配置'));
      });
    } finally { db.close(); }
  }
  async function config() { current = await store('get'); return current; }
  async function persist(c) { await store('put',c); current=c; }
  function lock(fn) {
    if (navigator.locks && navigator.locks.request) return navigator.locks.request('amoret-backup:'+SITE,fn);
    return fn();
  }
  async function request(path, {method='GET', token, body, raw=false, headers={}, timeout=120000} = {}) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(),timeout);
    try {
      const res = await fetch(BASE+path,{method,headers:{apikey:APIKEY,
        ...(token ? {Authorization:'Bearer '+token} : {}),
        ...(body !== undefined ? {'Content-Type':raw ? 'application/octet-stream' : 'application/json'} : {}),
        ...headers}, body:body === undefined ? undefined : raw ? body : JSON.stringify(body),
        cache:'no-store', signal:ctl.signal});
      if (!res.ok) {
        let detail; try {detail=await res.json();} catch (_) {detail={};}
        const err=new Error((detail.msg || detail.message || detail.error_description || detail.error || '请求失败')+' ('+res.status+')');
        err.status=res.status; throw err;
      }
      return res;
    } finally {clearTimeout(timer);}
  }
  async function auth(path,body) { return (await request('/auth/v1/'+path,{method:'POST',body})).json(); }
  function normalizeSession(s,old) {
    if (!s.access_token || !s.refresh_token) throw new Error('请先完成邮箱验证，再登录');
    const user=s.user || old && old.user;
    if (!user || !/^[0-9a-f-]{36}$/i.test(user.id)) throw new Error('无法验证账户身份');
    if(old && old.user && old.user.id!==user.id) throw new Error('账户身份发生变化，请重新登录');
    return {access_token:s.access_token,refresh_token:s.refresh_token,expires_at:Date.now()+Number(s.expires_in||3600)*1000,user:{id:user.id,email:user.email||old?.user?.email||''}};
  }
  async function refresh(c) {
    if (!c || !c.session) throw new Error('请先登录备份账户');
    if (c.session.expires_at > Date.now()+90000) return c;
    const s=await auth('token?grant_type=refresh_token',{refresh_token:c.session.refresh_token});
    c={...c,session:normalizeSession(s,c.session)};
    await persist(c); return c;
  }
  const objectPath = path => path.split('/').map(encodeURIComponent).join('/');
  const obj = path => '/storage/v1/object/'+BUCKET+'/'+objectPath(path);
  async function upload(c,path,blob) {
    await request(obj(path),{method:'POST',token:c.session.access_token,body:blob,raw:true,headers:{'x-upsert':'false','cache-control':'no-store'}});
  }
  async function download(c,path) {
    return (await request('/storage/v1/object/authenticated/'+BUCKET+'/'+objectPath(path),{token:c.session.access_token})).blob();
  }
  async function list(c,site=SITE,search='') {
    const prefix=c.session.user.id+'/'+site;
    let rows=[];
    for(let offset=0;offset<1000;offset+=100) {
      const items=await (await request('/storage/v1/object/list/'+BUCKET,{method:'POST',token:c.session.access_token,body:{prefix,limit:100,offset,sortBy:{column:'name',order:'desc'},search}})).json();
      if(!Array.isArray(items)) throw new Error('云端备份列表异常');
      rows.push(...items.filter(x=>x.id && typeof x.name==='string'));
      if(items.length<100) break;
    }
    return rows;
  }
  async function derive(pass,uid) {
    if (!window.isSecureContext || !crypto.subtle) throw new Error('此环境不支持安全加密');
    if (pass.length<12) throw new Error('加密口令至少12个字符，请妥善保管');
    const raw=await crypto.subtle.importKey('raw',enc.encode(pass),'PBKDF2',false,['deriveKey']);
    const salt=await crypto.subtle.digest('SHA-256',enc.encode('Amoret backup key v1:'+uid));
    return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},raw,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  async function seal(blob,key,path,compress=true) {
    let flag=0;
    if(compress && typeof CompressionStream==='function') {
      blob=await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob();
      flag=1;
    }
    if(blob.size+33>MAX) throw new Error('备份压缩后超过45MB，请先使用原有导出功能保存完整备份');
    const header=new Uint8Array(17);
    header.set([65,77,82,49,flag]);header.set(crypto.getRandomValues(new Uint8Array(12)),5);
    const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv:header.slice(5),additionalData:enc.encode(path+'|'+flag)},key,await blob.arrayBuffer());
    return new Blob([header,ciphertext],{type:'application/octet-stream'});
  }
  async function unseal(blob,key,path) {
    const buf=new Uint8Array(await blob.arrayBuffer());
    if(buf.length<33 || buf[0]!==65 || buf[1]!==77 || buf[2]!==82 || buf[3]!==49 || buf[4]>1) throw new Error('备份文件格式不正确');
    let plain;
    try {plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:buf.slice(5,17),additionalData:enc.encode(path+'|'+buf[4])},key,buf.subarray(17));}
    catch (_) {throw new Error('加密口令不匹配，或备份文件已损坏');}
    let out=new Blob([plain],{type:'application/json'});
    if(buf[4]) {
      if(typeof DecompressionStream!=='function') throw new Error('当前浏览器不支持解压，请使用新版浏览器');
      out=await new Response(out.stream().pipeThrough(new DecompressionStream('gzip'))).blob();
    }
    return out;
  }
  async function authorizeAccount(session, code) {
    const rows=await (await request('/rest/v1/amoret_members?select=user_id&limit=1',{token:session.access_token})).json();
    if(Array.isArray(rows)&&rows.some(x=>x.user_id===session.user.id))return;
    if(!code.trim())throw new Error('首次登录需要 Amoret 一次性激活码。请填写激活码后再登录。');
    const ok=await (await request('/rest/v1/rpc/amoret_activate',{method:'POST',token:session.access_token,body:{p_code:code.trim()}})).json();
    if(ok!==true)throw new Error('激活码无效、已使用或已过期；请先确认邮箱。');
  }
  async function verifyKey(c) {
    const name='keycheck-v1.amr', path=c.session.user.id+'/acheron/'+name;
    const rows=await list(c,'acheron',name);
    if(!rows.some(x=>x.name===name)) {
      const probe=await seal(new Blob(['Amoret private key v1']),c.key,path,false);
      try {await upload(c,path,probe);}
      catch(e) {
        const again=await list(c,'acheron',name);
        if(!again.some(x=>x.name===name)) throw e;
      }
    }
    const plain=await unseal(await download(c,path),c.key,path);
    if(await plain.text()!=='Amoret private key v1') throw new Error('密钥校验失败');
  }
  function snapshots(rows) {return rows.filter(x=>/^\d{13}-[a-f0-9]{32}-[a-f0-9]{32}\.amr$/.test(x.name)).sort((a,b)=>b.name.localeCompare(a.name));}
  const randomId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  // Automatic restore is restricted to the site's verified fresh-install adapter.
  // It never falls back to the normal overwrite importer on an existing device.
  // Do not start automatic enrollment or backup while restore is preparing
  // a database reload. Keep the guard until navigation on success.
  let restoring=false, restoreNeedsReload=false;
  async function firstRestore(){
    if(!window.AmoretFreshRestore)return {state:'adapter-not-ready'};
    if(restoring||restoreNeedsReload)return {state:'restore-in-progress'};
    restoring=true;
    try{
      const {recoverFirstLogin}=await import('./amoret-first-restore.mjs');
      const outcome=await lock(async()=>{
      const c=await refresh(await config());
      const siteAdapter=window.AmoretFreshRestore;
      const result=await recoverFirstLogin({
        eligible:()=>siteAdapter.eligible(),alreadyDone:async()=>!!(await config())?.firstRestore,
        loadLatest:async()=>{
          const row=snapshots(await list(c))[0];if(!row)return null;
          const path=c.session.user.id+'/'+SITE+'/'+row.name;
          const blob=await unseal(await download(c,path),c.key,path);
          if(blob.size>100*1024*1024)throw Error('备份过大，需手动恢复');
          return {name:row.name,payload:JSON.parse((await blob.text()).replace(/^\uFEFF/,''))};
        },
        validate:p=>siteAdapter.validate(p),restore:(p,guard)=>siteAdapter.restore(p,guard),
        markDone:async name=>{const latest=await config();if(latest?.session.user.id!==c.session.user.id)throw Error('账户已变化');await persist({...latest,firstRestore:name});}
      });
      if(result.state==='restored')restoreNeedsReload=true;
      return result;
    });
    return outcome;
    }finally{restoring=false;}
  }
  let autoEnrolling=false;
  // Default activation is safe only for a conversation whose identity and
  // baseline match an authenticated backup. Never auto-enroll an unrelated
  // local conversation or silently override an explicit pause/disable.
  async function maybeAutoSync(){
    const ctl=window.AmoretTextSyncAuto, siteAdapter=window.AmoretFreshRestore;
    if(restoring||restoreNeedsReload||autoEnrolling||!ctl?.autoEligible()||!siteAdapter?.matchScope)return {state:'not-eligible'};
    autoEnrolling=true;
    try{
      const snapshot=await lock(async()=>{
        if(restoring||restoreNeedsReload)return null;
        let c=await config();if(!c?.key||!c.session)return null;
        c=await refresh(c);
        const rows=snapshots(await list(c));
        const row=(c.firstRestore&&rows.find(x=>x.name===c.firstRestore))||rows[0];
        if(!row)return null;
        const path=c.session.user.id+'/'+SITE+'/'+row.name;
        const blob=await unseal(await download(c,path),c.key,path);
        if(blob.size>100*1024*1024)throw Error('备份过大，无法自动验证同步范围');
        return {userId:c.session.user.id,restoredHere:c.firstRestore===row.name,payload:JSON.parse((await blob.text()).replace(/^\uFEFF/,''))};
      });
      if(restoring||restoreNeedsReload)return {state:'restore-in-progress'};
      if(!snapshot)return {state:'no-backup'};
      const selection=await siteAdapter.matchScope(snapshot.payload,{userId:snapshot.userId,restoredHere:snapshot.restoredHere});
      if(!selection)return {state:'baseline-not-matched'};
      if(restoring||restoreNeedsReload||!ctl.autoEligible())return {state:'not-eligible'};
      const current=await config();
      if(restoring||restoreNeedsReload)return {state:'restore-in-progress'};
      if(current?.session.user.id!==snapshot.userId)return {state:'account-changed'};
      const ok=await ctl.autoStart({...selection,userId:snapshot.userId});
      if(ok)notice('已自动开启双设备同步');
      return {state:ok?'started':'not-eligible'};
    }finally{autoEnrolling=false;}
  }
  async function runBackup(manual=false) {
    if(busy || restoring || restoreNeedsReload || !adapter) return;
    busy=true;
    try {await lock(async()=>{
      if(restoring||restoreNeedsReload)return;
      let c=await config();
      if(!c || !c.key || (!manual&&!c.enabled)) return;
      if(!manual && (Date.now()-(c.lastAttempt||0)<300000 || Date.now()-(c.lastSuccess||0)<DAY)) return;
      c=await refresh(c);
      c={...c,lastAttempt:Date.now()};await persist(c);
      notice('正在读取本地备份，请勿关闭页面');
      const blob=await adapter(c.session.user.id);
      if(!(blob instanceof Blob)||blob.size<20) throw new Error('本地备份未准备好');
      // The key was checked at login. Check again before upload to prevent mixed passphrases.
      await verifyKey(c);
      const name=Date.now()+'-'+c.device+'-'+randomId()+'.amr';
      const path=c.session.user.id+'/'+SITE+'/'+name;
      const sealed=await seal(blob,c.key,path);
      notice('正在加密上传（'+(sealed.size/1048576).toFixed(1)+' MB）');
      await upload(c,path,sealed);
      const rows=snapshots(await list(c));
      if(!rows.some(x=>x.name===name && Number(x.metadata?.size)===sealed.size)) {
        throw new Error('上传后未能核实文件大小，已保留全部历史备份');
      }
      c={...c,lastSuccess:Date.now(),lastError:''};await persist(c);
      notice('备份成功：'+new Date(c.lastSuccess).toLocaleString());
      // Delete only older snapshots from this device, and only after a new file is verified.
      const own=rows.filter(x=>x.name.split('-')[1]===c.device);
      const stale=own.filter((x,i)=>i>=KEEP || (i>0 && Date.now()-Number(x.name.slice(0,13))>30*DAY));
      if(stale.length) {
        try {
          await request('/storage/v1/object/'+BUCKET,{method:'DELETE',token:c.session.access_token,body:{prefixes:stale.map(x=>c.session.user.id+'/'+SITE+'/'+x.name)}});
        } catch(e) { notice('备份成功，旧版本清理失败：'+readable(e)); }
      }
    });} catch(e) {
      notice('备份未完成：'+readable(e));
      try{const c=await config();if(c)await persist({...c,lastError:readable(e),lastAttempt:Date.now()});}catch(_){}
      if(manual) alert('备份未完成：'+readable(e));
    } finally {busy=false;}
  }
  async function backupList(target) {
    await lock(async()=>{
      const c=await refresh(await config()), rows=snapshots(await list(c));
      target.replaceChildren();
      if(!rows.length) target.textContent='暂无云端备份';
      for(const row of rows) {
        const label=new Date(Number(row.name.slice(0,13))).toLocaleString();
        const d=document.createElement('div');d.style.cssText='display:flex;align-items:center;gap:8px;margin:8px 0;flex-wrap:wrap';
        const t=document.createElement('span');t.textContent=label+' · '+(row.name.split('-')[1]===c.device?'本机':'其他设备')+' · '+(Number(row.metadata?.size||0)/1048576).toFixed(1)+'MB';
        d.append(t,button('下载恢复文件',()=>perform(async()=>{
          const latest=await refresh(await config());
          const path=latest.session.user.id+'/'+SITE+'/'+row.name;
          notice('正在下载并解密');
          const data=await unseal(await download(latest,path),latest.key,path);
          const url=URL.createObjectURL(data), a=document.createElement('a');
          a.href=url;a.download=SITE+'-backup-'+new Date(Number(row.name.slice(0,13))).toISOString().replace(/[:.]/g,'-')+'.json';
          document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
          notice('已生成恢复文件，请使用本站原有导入功能；不会自动覆盖本地记录。');
        })));
        target.append(d);
      }
    });
  }
  function button(text,action) {
    const b=document.createElement('button');b.type='button';b.textContent=text;
    b.style.cssText='border:1px solid #d7b0c3;border-radius:9px;padding:9px 12px;background:#f9edf3;color:#68465a;font:inherit;cursor:pointer;margin:3px 3px 3px 0';
    b.onclick=()=>{Promise.resolve(action()).catch(e=>notice(readable(e)));};return b;
  }
  async function perform(fn) {
    if(busy){notice('有任务正在进行，请稍后再操作');return;}
    busy=true;try{await fn();}catch(e){notice(readable(e));}finally{busy=false;}
  }
  function paragraph(text) {const p=document.createElement('p');p.textContent=text;p.style.cssText='font-size:13px;line-height:1.55;margin:9px 0';return p;}
  function input(type,placeholder) {const i=document.createElement('input');i.type=type;i.placeholder=placeholder;i.autocomplete=type==='email'?'email':'off';i.style.cssText='box-sizing:border-box;width:100%;font:inherit;border:1px solid #d7b0c3;border-radius:8px;padding:10px;margin:5px 0;background:white;color:#352330';return i;}
  async function render() {
    if(!panel)return;
    const c=await config();
    panel.replaceChildren();
    const h=document.createElement('h3');h.textContent=NAME+' · 备份与同步';h.style.margin='0 0 10px';
    panel.append(h,button('关闭',()=>{if(panel){panel.parentElement.remove();panel=null;statusEl=null;}}),
      paragraph('云端保存加密备份与明确开启的同步事件。两端使用同一账户、同一加密口令。备份恢复与增量同步相互独立。'));
    statusEl=paragraph(c?(c.lastError?'上次备份失败：'+c.lastError:c.lastSuccess?'上次成功：'+new Date(c.lastSuccess).toLocaleString():'尚未备份'):'尚未登录');
    statusEl.setAttribute('role','status');panel.append(statusEl);
    if(!c) {
      const email=input('email','邮箱'), pwd=input('password','备份账户密码'), pass=input('password','独立加密口令（至少12字符）'), invite=input('password','一次性激活码（仅首次登录）');
      panel.append(paragraph('首次使用请注册，完成邮箱验证后填写一次性激活码再登录。密码用于登录，加密口令用于保护备份；忘记加密口令将无法恢复。两个网站、电脑和手机均使用同一账号及加密口令，激活码只需使用一次。'),email,pwd,pass,invite);
      panel.append(button('注册账户',()=>perform(async()=>{
        if(!email.value.trim()||pwd.value.length<8)throw new Error('请输入有效邮箱及至少8位账户密码');
        await auth('signup',{email:email.value.trim(),password:pwd.value});
        notice('注册请求已提交。请检查邮箱、完成验证，再返回登录。');
      })),button('登录并设置加密',()=>perform(async()=>{
        if(!email.value.trim()||!pwd.value||pass.value.length<12)throw new Error('请填写邮箱、账户密码及至少12字符的加密口令');
        const s=normalizeSession(await auth('token?grant_type=password',{email:email.value.trim(),password:pwd.value}));
        await authorizeAccount(s,invite.value);
        const next={session:s,key:await derive(pass.value,s.user.id),device:randomId(),enabled:false,lastSuccess:0,lastAttempt:0,lastError:''};
        await verifyKey(next);await persist(next);pwd.value='';pass.value='';invite.value='';await render();
        try{const r=await firstRestore();if(r.state==='restored'){notice('历史记录已自动恢复');window.AmoretFreshRestore?.afterRestore?.();return;}else if(r.state==='existing-local-data'||r.state==='local-changed')notice('本机已有数据，已保留原记录，不自动覆盖。');}catch(e){notice('自动恢复未完成：'+readable(e));}
        try{await maybeAutoSync();}catch(e){notice('自动同步暂未开启：'+readable(e));}
      })));
      return;
    }
    panel.append(paragraph('已登录：'+c.session.user.email));
    const toggle=document.createElement('input');toggle.type='checkbox';toggle.checked=!!c.enabled;
    const lab=document.createElement('label');lab.style.cssText='display:block;padding:10px 0';lab.append(toggle,document.createTextNode('  每日自动备份（网页/App保持运行或再次打开时）'));
    toggle.onchange=()=>{const want=toggle.checked;if(busy){toggle.checked=!want;notice('备份任务进行中，请稍后修改');return;}
      perform(async()=>{await lock(async()=>{const latest=await config();if(!latest)throw new Error('请重新登录');await persist({...latest,enabled:want});});notice(want?'自动备份已开启':'自动备份已关闭');}).then(()=>{if(want)runBackup();});
    };
    const syncBox=document.createElement('section');
    syncBox.style.cssText='border-top:1px solid #d7b0c3;margin-top:12px;padding-top:12px';
    const syncTitle=document.createElement('h4');syncTitle.textContent='双设备同步（试验版）';syncBox.append(syncTitle);
    syncBox.append(paragraph('登录后会自动检查同一份备份与会话身份，确认匹配时自动开启；不匹配时保留本地记录。暂停或关闭后不会自动开启。'));
    const syncStatus=paragraph('读取同步状态…');syncStatus.setAttribute('role','status');syncBox.append(syncStatus);
    const selection=document.createElement('select');selection.style.cssText='width:100%;padding:8px;margin:6px 0;border:1px solid #d7b0c3;border-radius:8px;background:#fff;color:#352330';
    let selectedReady=SITE==='acheron';
    if(SITE==='ashveil'){
      const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='选择已恢复的单聊联系人';selection.append(placeholder);syncBox.append(selection);
      try{
        const choices=await window.AmoretSyncContacts?.()||[];
        for(const item of choices){const option=document.createElement('option');option.value=String(item.id);option.textContent=item.name||'联系人 '+item.id;selection.append(option);}
        selection.onchange=()=>{selectedReady=!!selection.value;updateSync();};
      }catch(e){syncStatus.textContent=readable(e);}
    }
    const ctl=()=>window.AmoretTextSyncAuto;
    const syncAction=async fn=>{try{if(!ctl())throw Error('同步模块尚未准备好');await fn(ctl());}catch(e){notice(readable(e));}finally{updateSync();}};
    const enableBtn=button('开启自动同步',()=>syncAction(async x=>{
      if(!selectedReady&&!x.configuration())throw Error('请选择联系人');
      const previous=x.configuration();
      if(!previous&&!confirm('确认手机和电脑已从同一份备份恢复？此试验版不会自动合并旧记录。'))return;
      await x.start(SITE==='ashveil'?Number(previous?.contactId||selection.value):undefined);
    }));
    const pauseBtn=button('暂停同步',()=>syncAction(x=>x.pause()));
    const nowBtn=button('立即同步',()=>syncAction(x=>x.syncNow()));
    const offBtn=button('关闭同步',()=>syncAction(x=>{
      if(confirm('关闭后，本机将恢复独立聊天；未同步内容与回复任务不会被删除。确认关闭？'))x.disable();
    }));
    syncBox.append(enableBtn,pauseBtn,nowBtn,offBtn,paragraph('支持普通文字、部分字卡、小型内嵌媒体和部分设置。群聊及大文件尚未同步。'));
    function updateSync(){
      try{
        const x=ctl();if(!x){syncStatus.textContent='同步模块正在加载';enableBtn.disabled=true;return;}
        const st=x.status(),cfg=x.configuration();
        const names={off:'未运行',ready:'已启用',syncing:'正在同步',offline:'离线，等待联网',retry:'暂时失败，自动重试'};
        syncStatus.textContent=(cfg?.paused?'已暂停':names[st.state]||st.state)+(st.lastSuccess?' · 上次成功 '+new Date(st.lastSuccess).toLocaleTimeString():'')+
          ' · 待回复 '+st.replies.pending+' · 待核对 '+st.replies.uncertain+(st.error?' · '+st.error:'');
        enableBtn.textContent=cfg?'恢复自动同步':'开启自动同步';enableBtn.disabled=st.enabled||(!selectedReady&&!cfg);pauseBtn.disabled=!st.enabled;nowBtn.disabled=!st.enabled||st.busy;offBtn.disabled=!cfg;
        if(SITE==='ashveil'){selection.disabled=!!cfg;if(cfg)selection.value=String(cfg.contactId);}
      }catch(e){syncStatus.textContent=readable(e);enableBtn.disabled=true;}
    }
    panel.append(syncBox);updateSync();
    const syncTimer=setInterval(()=>{if(!syncBox.isConnected){clearInterval(syncTimer);return;}updateSync();},1000);
    const target=document.createElement('div');
    panel.append(lab,paragraph('每台设备最多保留5个成功版本、最长30天（至少保留最新一个）。单个压缩加密文件上限45MB。失败不会删除旧版本。'),
      button('立即备份',()=>runBackup(true)),button('查看云端备份',()=>perform(()=>backupList(target))),
      button('退出本机账户',()=>perform(async()=>{window.AmoretTextSyncAuto?.pause();await lock(()=>store('delete'));current=null;await render();})),target);
  }
  async function open() {
    if(panel)return;
    const shade=document.createElement('div');shade.style.cssText='position:fixed;inset:0;z-index:2147483646;background:#0006;display:flex;align-items:center;justify-content:center;padding:14px;box-sizing:border-box';
    panel=document.createElement('div');panel.id='amoret-backup-panel';panel.setAttribute('role','dialog');panel.setAttribute('aria-label',NAME+' · 备份与同步');panel.setAttribute('aria-modal','true');panel.style.cssText='width:min(460px,100%);max-height:85vh;overflow:auto;background:#fff7fa;color:#352330;border-radius:18px;padding:18px;box-sizing:border-box;font:15px/1.5 system-ui,sans-serif;box-shadow:0 10px 40px #0003';
    shade.append(panel);document.body.append(shade);try{await render();}catch(e){panel.append(paragraph(readable(e)),button('关闭',()=>{shade.remove();panel=null;statusEl=null;}));}
  }
  // Account-only, latest-state diagnostics. No message bodies, names, keys,
  // raw local IDs or exception strings leave the device.
  let diagnosticBusy=false,autoDiagnostic='none';
  async function reportSyncHealth(){
    if(diagnosticBusy)return;
    diagnosticBusy=true;
    try{
      const c=await config();
      if(!c?.key||!c.session?.access_token||!c.device)return;
      const ctl=window.AmoretTextSyncAuto;
      const cfg=ctl?.configuration();
      const st=ctl?.status();
      const hash=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([c.session.user.id,SITE,x])))),b=>b.toString(16).padStart(2,'0')).join('');
      const e=String(st?.error||'');
      const reason=e?(/conversation|scope|contact|会话|联系人/i.test(e)?'scope':/lock/i.test(e)?'locks':/encrypt|decrypt|crypto|identity conflict/i.test(e)?'crypto':/flush|storage|indexeddb|database/i.test(e)?'storage':/401|403|account|key|login|登录/i.test(e)?'auth':/network|fetch|timeout|abort|offline|50[0-9]/i.test(e)?'network':'other'):cfg?'none':autoDiagnostic;
      const ua=navigator.userAgent||'';
      const platform=/Android/i.test(ua)?'android':/iPhone|iPad|iPod/i.test(ua)?'ios':/Macintosh|Mac OS X/i.test(ua)?'mac':'other';
      const count=x=>Number.isSafeInteger(x)&&x>=0?x:null;
      const body={site:SITE,device_hash:await hash('device:'+c.device),scope_hash:cfg&&cfg.userId===c.session.user.id?await hash('scope:'+cfg.conversation):null,
        state:!ctl?'not-ready':cfg?.paused?'paused':!cfg?'unenrolled':st?.state||'off',reason,
        cursor:count(st?.result?.cursor),sent:count(st?.result?.sent),received:count(st?.result?.received),platform,observed_at:new Date().toISOString()};
      await request('/rest/v1/amoret_sync_health?on_conflict=user_id%2Csite%2Cdevice_hash',{method:'POST',token:c.session.access_token,headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body,timeout:8000});
    }catch(e){console.debug('[amoret diagnostics] unavailable');}
    finally{diagnosticBusy=false;}
  }
  // Check the cloud sequence without rehashing or rewriting the entire local
  // conversation on every foreground poll. The normal cycle still verifies,
  // decrypts and persists every event, and handles offline retries.
  let probing=false;
  async function checkForMessages(){
    if(probing||document.hidden||navigator.onLine===false)return;
    const ctl=window.AmoretTextSyncAuto,st=ctl?.status();
    const cursor=st?.result?.cursor;
    if(!st?.enabled||st.busy||st.state!=='ready'||!Number.isSafeInteger(cursor))return;
    probing=true;
    try{
      const c=current;
      if(!c?.session||c.session.user.id!==st.scope.userId||c.session.expires_at<=Date.now())return;
      const rows=await (await request('/rest/v1/amoret_sync_events?select=seq&site=eq.'+SITE+'&seq=gt.'+cursor+'&limit=1',
        {token:c.session.access_token,timeout:4000})).json();
      const latest=ctl.status();
      if(rows.length&&latest.scope===st.scope&&latest.enabled&&!latest.busy&&latest.result?.cursor===cursor)ctl.syncNow();
    }catch(_){/* The periodic full cycle handles network and auth errors. */}
    finally{probing=false;}
  }
  function start(build) {
    adapter=build;if(started)return;started=true;
    // Only opt-in users are scheduled. Never navigate, reload, restore or touch chat state.
    const tryAuto=()=>maybeAutoSync().then(r=>{
      if(['baseline-not-matched','no-backup','not-eligible','restore-in-progress','account-changed'].includes(r?.state))autoDiagnostic=r.state;
      else autoDiagnostic='none';
      void reportSyncHealth();
    }).catch(e=>{autoDiagnostic='other';console.warn('[amoret automatic enrollment]',e);void reportSyncHealth();});
    setTimeout(tryAuto,5000);
    // Startup might precede session loading or a network connection.
    // Retry only when no enrolled/paused/disabled scope exists.
    setInterval(tryAuto,60000);
    setTimeout(reportSyncHealth,10000);
    setInterval(reportSyncHealth,30000);
    setInterval(checkForMessages,1500);
    window.addEventListener('online',tryAuto);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)tryAuto();});
    setTimeout(()=>runBackup(),30000);
    setInterval(()=>runBackup(),300000);
    window.addEventListener('online',()=>runBackup());
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)runBackup();});
  }
  // Explicit pilot only: reuse the authenticated backup account/key without exporting secrets.
  async function withSyncTransport(fn,{localOnly=false}={}) {
    if(typeof fn!=='function')throw Error('Invalid sync callback');
    if(!navigator.locks || !navigator.locks.request)throw Error('Cross-tab locking is required for sync');
    return lock(async()=>{
      const c=localOnly?await config():await refresh(await config());
      if(!c?.session||!c.key)throw Error('Missing encryption key');
      const {createSyncTransport}=await import('./amoret-sync-transport.mjs');
      const transport=createSyncTransport({site:SITE,userId:c.session.user.id,key:c.key,
        request:(path,options={})=>{if(localOnly)throw Error('Local-only sync operation');return request(path,{...options,token:c.session.access_token,timeout:30000});}});
      const {createReplyClaims}=await import('./amoret-reply-claims.mjs');
      const claims=createReplyClaims({site:SITE,device:c.device,
        request:(path,options={})=>{if(localOnly)throw Error('Local-only sync operation');return request(path,{...options,token:c.session.access_token,timeout:30000});}});
      return fn({transport,claims,userId:c.session.user.id,site:SITE});
    });
  }
  window.AmoretBackup={open,start,withSyncTransport,firstRestore,maybeAutoSync};
})();
