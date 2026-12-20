#!/usr/bin/env node
// 移动云电脑保活（独立精简版）：纯本地、凭证口令加密、Web面板局域网访问+访问密码
const fs=require('fs'),path=require('path'),crypto=require('crypto'),http=require('http');
const {YdpcClient}=require('./ydpc/ydpc_client');
const DATA=process.env.YDPC_DATA_DIR||path.join(__dirname,'..','data');
fs.mkdirSync(DATA,{recursive:true,mode:0o700});
const CFG=path.join(DATA,'accounts.enc.json');
const PASS=process.env.YDPC_PASSPHRASE||'';
const PANEL_PASS=process.env.YDPC_PANEL_PASSWORD||PASS;
const BIND=process.env.YDPC_BIND||'0.0.0.0'; // 默认局域网可访问（访问密码保护）；只想本机设 YDPC_BIND=127.0.0.1
const PORT=parseInt(process.env.YDPC_HEALTH_PORT||process.env.YDPC_PANEL_PORT||'18767');
function key(){return crypto.scryptSync(PASS,'ydpc-keepalive-v1',32)}
function save(accs){if(!PASS)return;const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key(),iv);
 const enc=Buffer.concat([c.update(JSON.stringify(accs),'utf8'),c.final()]);
 fs.writeFileSync(CFG,JSON.stringify({iv:iv.toString('base64'),tag:c.getAuthTag().toString('base64'),data:enc.toString('base64')}),{mode:0o600});}
function load(){try{if(!PASS||!fs.existsSync(CFG))return null;const o=JSON.parse(fs.readFileSync(CFG,'utf8'));
 const d=crypto.createDecipheriv('aes-256-gcm',key(),Buffer.from(o.iv,'base64'));d.setAuthTag(Buffer.from(o.tag,'base64'));
 return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data,'base64')),d.final()]).toString('utf8'));}catch(e){console.error('配置解密失败，检查YDPC_PASSPHRASE');process.exit(1)}}
// 日志环形缓冲（面板查看，手机号打码）
const logs=[];
function mask(s){return String(s).replace(/1\d{10}/g,m=>m.slice(0,3)+'****'+m.slice(7))}
function log(src,msg){const line=new Date().toISOString()+' '+src+' '+mask(msg);
 logs.push(line);if(logs.length>500)logs.splice(0,logs.length-500);console.log(line);}
// 账号来源：加密落盘优先，其次环境变量 YDPC_ACCOUNTS="手机号:密码:备注,..." 首次导入
let accounts=load();
if(!accounts){const raw=process.env.YDPC_ACCOUNTS||'';
 accounts=raw.split(',').filter(Boolean).map((s,i)=>{const[user,password,name]=s.split(':');
  return{id:'acc'+Date.now().toString(36)+i,user:(user||'').trim(),password:(password||'').trim(),name:(name||user||'').trim(),platform:'ydpc',
   features:{keepAlive:true},keepaliveInterval:parseInt(process.env.YDPC_INTERVAL||'600'),autoBoot:process.env.YDPC_AUTO_BOOT!=='0'};})
  .filter(a=>a.user&&a.password);
 if(accounts.length&&PASS)save(accounts);
 if(!PASS&&accounts.length)log('WARN','未设YDPC_PASSPHRASE，凭证不落盘，面板添加的账号重启丢失');
 if(!accounts.length)log('WARN','暂无账号：打开面板添加，或设置 YDPC_ACCOUNTS=手机号:密码:备注');}
const clients=[];
function makeClient(acc){const c=new YdpcClient(acc,{appendLog:(src,msg)=>log(src,msg),saveConfig:()=>save(accounts)});
 clients.push(c);return c;}
accounts.forEach(makeClient);
async function startClient(c){await c.login().catch(e=>log('LOGIN','['+(c.account.name||'')+'] 登录失败: '+(e&&e.message||e)));
 if(c.account.features&&c.account.features.keepAlive===false){log('KEEP','['+(c.account.name||'')+'] 保活已关闭，跳过');return;}
 if(!c.workerRunning)c.startKeepAliveWorker();}
// ---- Web面板 ----
const smsPending=new Map(); // phone -> {client,acc,lastSend,attempts,exp}
const sessions=new Map(); // token -> {exp,csrf}
const fails=new Map();    // ip -> {n,until}
function sha(s){return crypto.createHash('sha256').update(String(s)).digest()}
function authed(req){const m=/(?:^|;\s*)ydpc_sess=([a-f0-9]+)/.exec(req.headers.cookie||'');
 if(!m)return null;const s=sessions.get(m[1]);if(!s||s.exp<Date.now()){sessions.delete(m[1]);return null;}return{token:m[1],csrf:s.csrf};}
function body(req){return new Promise((res,rej)=>{let n=0;const ch=[];
 req.on('data',d=>{n+=d.length;if(n>16384){rej(new Error('too large'));req.destroy();}else ch.push(d);});
 req.on('end',()=>{try{res(JSON.parse(Buffer.concat(ch).toString('utf8')||'{}'))}catch(e){rej(e)}});req.on('error',rej);});}
function json(res,code,obj){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
 'X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj));}
function statusList(){return clients.map(c=>({id:c.account.id,name:c.account.name||'',user:mask(c.account.user||''),
 status:(c.metrics&&c.metrics.status)||'unknown',result:(c.metrics&&c.metrics.lastHeartbeatResult)||'',
 at:(c.metrics&&c.metrics.lastHeartbeatTime)||'',keepAlive:!(c.account.features&&c.account.features.keepAlive===false),
 running:!!c.workerRunning,autoBoot:!!c.account.autoBoot,authMode:c.account.authMode||(c.account.password?'password':'sms'),needsSms:(!c.account.password||c.account.authMode==='sms')&&!(c.sohoClient&&c.sohoClient.sohoToken),
 vms:((c.metrics&&c.metrics.vms)||[]).map(v=>({name:v.vmName||'',status:v.vmStatus||'',remain:v.remainText||''}))}));}
const PAGE=`<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>移动云电脑保活</title>
<style>body{font-family:system-ui,sans-serif;margin:16px;background:#111;color:#eee}h1{font-size:20px}
.card{background:#1d1d1d;border:1px solid #333;border-radius:10px;padding:12px;margin:10px 0}
input,button{padding:8px;border-radius:6px;border:1px solid #444;background:#222;color:#eee;margin:2px}
button{cursor:pointer}.on{color:#4ade80}.off{color:#f87171}pre{white-space:pre-wrap;font-size:12px;max-height:300px;overflow:auto}
small{color:#999}</style></head><body><h1>移动云电脑保活</h1><div id="app">加载中…</div>
<script>
let csrf='';
async function api(p,m,b){const r=await fetch(p,{method:m||'GET',headers:{'Content-Type':'application/json','X-CSRF':csrf},
 body:b?JSON.stringify(b):undefined});const d=await r.json().catch(()=>({}));if(d.csrf)csrf=d.csrf;return[r.status,d];}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function render(){const[code,d]=await api('/api/status');
 if(code===401){document.getElementById('app').innerHTML='<div class="card"><p>请输入面板密码</p>'+
  '<input id="pw" type="password" placeholder="访问密码"><button onclick="login()">登录</button></div>';return;}
 let h='';
 for(const a of d.accounts){h+='<div class="card"><b>'+esc(a.name)+'</b> <small>'+esc(a.user)+'</small> '+
  '<span class="'+(a.status==='online'?'on':'off')+'">'+esc(a.status)+'</span><br><small>'+esc(a.result)+' '+esc(a.at)+'</small>'+
  (a.vms.length?'<br><small>'+a.vms.map(v=>esc(v.name)+' '+esc(v.status)+' '+esc(v.remain)).join('；')+'</small>':'')+
  (a.needsSms?'<br><span class="off">登录态失效，需验证码补登（在下方验证码登录填同一手机号）</span>':'')+
  '<br><label><input type="checkbox" '+(a.keepAlive?'checked':'')+' onchange="toggle(\\''+a.id+'\\',this.checked)"> 保活</label> '+
  '<button onclick="del(\\''+a.id+'\\')">删除</button></div>';}
 if(!d.accounts.length)h+='<div class="card">暂无账号，下面添加</div>';
 h+='<div class="card"><b>验证码登录</b> <small>无需密码，登录态加密保存；失效后在面板重新收码补登</small><br>'+
  '<input id="su" placeholder="手机号"><input id="sn" placeholder="备注（可选）">'+
  '<button id="sendBtn" onclick="sendSms()">发送验证码</button><br>'+
  '<input id="sc" placeholder="短信验证码" inputmode="numeric"><button onclick="smsLogin()">验证码登录并保活</button></div>';
 h+='<div class="card"><b>密码添加账号</b><br><input id="u" placeholder="手机号"><input id="p" type="password" placeholder="和家亲密码">'+
  '<input id="n" placeholder="备注"><button onclick="add()">添加并保活</button></div>';
 h+='<div class="card"><b>日志</b><pre id="logs"></pre></div>';
 h+='<button onclick="logout()">退出登录</button>';
 document.getElementById('app').innerHTML=h;
 const[,l]=await api('/api/logs');document.getElementById('logs').textContent=(l.logs||[]).join('\\n');}
async function login(){const[code]=await api('/api/login','POST',{password:document.getElementById('pw').value});
 if(code!==200)alert('密码错误');render();}
async function logout(){await api('/api/logout','POST',{});csrf='';render();}
async function toggle(id,on){await api('/api/toggle','POST',{id:id,on:on});render();}
async function del(id){if(confirm('删除该账号？')){await api('/api/accounts/delete','POST',{id:id});render();}}
async function sendSms(){const u=document.getElementById('su').value.trim();
 const[code,d]=await api('/api/sms/send','POST',{user:u,name:document.getElementById('sn').value});
 if(code!==200){alert(d.error||'发送失败');return;}
 alert('验证码已发送到 '+u+'，请查收短信');
 let t=60;const btn=document.getElementById('sendBtn');if(btn){btn.disabled=true;
  const iv=setInterval(()=>{t--;if(!document.getElementById('sendBtn')){clearInterval(iv);return;}
   btn.textContent=t>0?t+'秒后重发':'发送验证码';if(t<=0){btn.disabled=false;clearInterval(iv);}},1000);}}
async function smsLogin(){const[code,d]=await api('/api/sms/login','POST',{user:document.getElementById('su').value.trim(),
 code:document.getElementById('sc').value.trim(),name:document.getElementById('sn').value});
 if(code!==200){alert(d.error||'登录失败');return;}alert('登录成功，已开始保活');render();}
async function add(){const[code,d]=await api('/api/accounts','POST',{user:document.getElementById('u').value,
 password:document.getElementById('p').value,name:document.getElementById('n').value});
 if(code!==200)alert(d.error||'添加失败');render();}
render();setInterval(()=>{if(csrf&&document.activeElement&&document.activeElement.tagName!=='INPUT')render();},10000);
</script></body></html>`;
// Host白名单：本机+局域网私有地址/本机名放行，公网域名/IP拒绝（防DNS重绑定；面板另有访问密码+CSRF）
function hostAllowed(h){
 let host=String(h||'').trim().toLowerCase();if(!host)return false;
 if(host.startsWith('[')){const end=host.indexOf(']');if(end<0)return false;
  const ip=host.slice(1,end);
  return ip==='::1'||/^f[cd][0-9a-f]{2}:/.test(ip)||/^fe[89ab][0-9a-f]:/.test(ip);}
 host=host.replace(/:\d+$/,'').replace(/\.$/,'');
 if(host==='localhost'||host.endsWith('.local')||/^[a-z0-9-]+$/.test(host))return true;
 const m=/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);if(!m)return false;
 if(m.slice(1).some(x=>+x>255))return false;
 const a=+m[1],b=+m[2];
 return a===127||a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||
  (a===169&&b===254)||(a===100&&b>=64&&b<=127);
}
const server=http.createServer(async(req,res)=>{
 try{
  if(!hostAllowed(req.headers.host))return json(res,403,{error:'仅局域网/本机访问'});
  if(req.method==='POST'&&req.headers.origin&&!hostAllowed(String(req.headers.origin).replace(/^https?:\/\//,'')))
   return json(res,403,{error:'来源不允许'});
  const url=req.url.split('?')[0];
  if(req.method==='GET'&&(url==='/'||url==='/index.html')){
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    'Content-Security-Policy':"default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';connect-src 'self'",
    'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'});return res.end(PAGE);}
  if(url==='/healthz')return json(res,200,authed(req)?{ok:true,accounts:statusList()}:{ok:true});
  if(req.method==='POST'&&url==='/api/login'){
   const ip=req.socket.remoteAddress||'';const f=fails.get(ip);
   if(f&&f.until>Date.now())return json(res,429,{error:'尝试过多，稍后再试'});
   const b=await body(req);
   if(!PANEL_PASS||!crypto.timingSafeEqual(sha(b.password||''),sha(PANEL_PASS))){
    const n=(f?f.n:0)+1;fails.set(ip,{n,until:n>=5?Date.now()+5*60*1000:0});
    return json(res,401,{error:'密码错误'});}
   fails.delete(ip);
   const token=crypto.randomBytes(24).toString('hex'),csrf=crypto.randomBytes(16).toString('hex');
   sessions.set(token,{exp:Date.now()+12*3600*1000,csrf});
   res.setHeader('Set-Cookie','ydpc_sess='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200');
   return json(res,200,{ok:true,csrf});}
  const sess=authed(req);
  if(!sess)return json(res,401,{error:'未登录'});
  if(req.method==='GET'&&url==='/api/status')return json(res,200,{accounts:statusList(),csrf:sess.csrf});
  if(req.method==='GET'&&url==='/api/logs')return json(res,200,{logs:logs.slice(-200)});
  if(req.method==='POST'){
   if(req.headers['x-csrf']!==sess.csrf)return json(res,403,{error:'CSRF校验失败'});
   const b=await body(req);
   if(url==='/api/logout'){sessions.delete(sess.token);
    res.setHeader('Set-Cookie','ydpc_sess=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return json(res,200,{ok:true});}
   if(url==='/api/toggle'){const c=clients.find(x=>x.account.id===b.id);
    if(!c)return json(res,404,{error:'账号不存在'});
    c.account.features=c.account.features||{};c.account.features.keepAlive=!!b.on;save(accounts);
    if(b.on){log('PANEL','['+(c.account.name||'')+'] 面板开启保活');startClient(c);}
    else{log('PANEL','['+(c.account.name||'')+'] 面板关闭保活');c.stopKeepAliveWorker&&c.stopKeepAliveWorker();}
    return json(res,200,{ok:true});}
   if(url==='/api/sms/send'){
    const user=String(b.user||'').trim();
    if(!/^1\d{10}$/.test(user))return json(res,400,{error:'手机号不正确'});
    const now=Date.now();let pend=smsPending.get(user);
    if(pend&&now-pend.lastSend<60000)return json(res,429,{error:'发送太频繁，请60秒后再试'});
    try{
     const exist=clients.find(x=>x.account.user===user);
     if(exist){await exist.sendSmsCode(user);
      smsPending.set(user,{client:exist,acc:exist.account,existing:true,lastSend:now,attempts:0,exp:now+10*60*1000});}
     else{
      if(!pend||pend.existing||pend.exp<now){
       const acc={id:'acc'+Date.now().toString(36),user,password:'',authMode:'sms',
        name:String(b.name||user).trim().slice(0,32),platform:'ydpc',features:{keepAlive:true},
        keepaliveInterval:parseInt(process.env.YDPC_INTERVAL||'600'),autoBoot:process.env.YDPC_AUTO_BOOT!=='0'};
       pend={client:new YdpcClient(acc,{appendLog:(src,msg)=>log(src,msg),saveConfig:()=>save(accounts)}),acc,existing:false,attempts:0};
      }
      if(b.name)pend.acc.name=String(b.name).trim().slice(0,32);
      await pend.client.sendSmsCode(user);
      pend.lastSend=now;pend.attempts=0;pend.exp=now+10*60*1000;smsPending.set(user,pend);
     }
     log('PANEL','验证码已发送 '+mask(user));
     return json(res,200,{ok:true});
    }catch(e){log('PANEL','验证码发送失败 '+mask(user)+': '+(e&&e.message||e));
     return json(res,502,{error:'发送失败: '+(e&&e.message||e)});}}
   if(url==='/api/sms/login'){
    const user=String(b.user||'').trim(),code=String(b.code||'').trim();
    if(!/^1\d{10}$/.test(user)||!/^\d{4,8}$/.test(code))return json(res,400,{error:'手机号或验证码不正确'});
    const pend=smsPending.get(user);
    if(!pend||pend.exp<Date.now())return json(res,400,{error:'请先发送验证码（或验证码已过期）'});
    if(++pend.attempts>5){smsPending.delete(user);return json(res,429,{error:'尝试过多，请重新发送验证码'});}
    try{
     const r=await pend.client.smsRelogin(code,user);
     smsPending.delete(user);
     if(!pend.existing){
      if(b.name)pend.acc.name=String(b.name).trim().slice(0,32);
      accounts.push(pend.acc);clients.push(pend.client);save(accounts);
      log('PANEL','验证码登录添加账号 '+mask(user)+(PASS?'（登录态已加密落盘）':'（未设口令，重启丢失）'));
     }else log('PANEL','验证码补登成功 '+mask(user));
     pend.acc.features=pend.acc.features||{};if(pend.acc.features.keepAlive===false)pend.acc.features.keepAlive=true;
     save(accounts);startClient(pend.client);
     return json(res,200,{ok:true,vmCount:r.vmCount});
    }catch(e){log('PANEL','验证码登录失败 '+mask(user)+': '+(e&&e.message||e));
     return json(res,502,{error:'登录失败: '+(e&&e.message||e)});}}
   if(url==='/api/accounts'){
    const user=String(b.user||'').trim(),password=String(b.password||'');
    if(!/^1\d{10}$/.test(user)||!password)return json(res,400,{error:'手机号或密码不正确'});
    if(accounts.some(a=>a.user===user))return json(res,400,{error:'该账号已存在'});
    const acc={id:'acc'+Date.now().toString(36),user,password,name:String(b.name||user).trim().slice(0,32),
     platform:'ydpc',features:{keepAlive:true},keepaliveInterval:parseInt(process.env.YDPC_INTERVAL||'600'),
     autoBoot:process.env.YDPC_AUTO_BOOT!=='0'};
    accounts.push(acc);save(accounts);
    log('PANEL','添加账号 '+mask(user)+(PASS?'（已加密落盘）':'（未设口令，重启丢失）'));
    startClient(makeClient(acc));
    return json(res,200,{ok:true});}
   if(url==='/api/accounts/delete'){const i=clients.findIndex(x=>x.account.id===b.id);
    if(i<0)return json(res,404,{error:'账号不存在'});
    clients[i].stopKeepAliveWorker&&clients[i].stopKeepAliveWorker();
    log('PANEL','删除账号 '+(clients[i].account.name||''));
    clients.splice(i,1);accounts.splice(accounts.findIndex(a=>a.id===b.id),1);save(accounts);
    return json(res,200,{ok:true});}
  }
  return json(res,404,{error:'not found'});
 }catch(e){return json(res,500,{error:String(e&&e.message||e)});}
});
(async()=>{for(const c of clients)await startClient(c);
 log('START','保活已启动，账号数 '+clients.length);
 if(!PANEL_PASS)log('WARN','未设 YDPC_PANEL_PASSWORD/YDPC_PASSPHRASE，面板无法登录');
 server.listen(PORT,BIND,()=>log('PANEL','面板 http://'+BIND+':'+PORT+'（局域网用本机IP:'+PORT+' 访问，访问密码保护；勿做公网端口转发）'));})();
process.on('SIGTERM',()=>{clients.forEach(c=>c.stopKeepAliveWorker&&c.stopKeepAliveWorker());process.exit(0)});
