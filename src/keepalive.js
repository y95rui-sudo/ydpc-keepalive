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
function saveFile(file,obj){if(!PASS)return;const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key(),iv);
 const enc=Buffer.concat([c.update(JSON.stringify(obj),'utf8'),c.final()]);
 fs.writeFileSync(file,JSON.stringify({iv:iv.toString('base64'),tag:c.getAuthTag().toString('base64'),data:enc.toString('base64')}),{mode:0o600});}
function loadFile(file){try{if(!PASS||!fs.existsSync(file))return null;const o=JSON.parse(fs.readFileSync(file,'utf8'));
 const d=crypto.createDecipheriv('aes-256-gcm',key(),Buffer.from(o.iv,'base64'));d.setAuthTag(Buffer.from(o.tag,'base64'));
 return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data,'base64')),d.final()]).toString('utf8'));}catch(e){console.error('配置解密失败，检查YDPC_PASSPHRASE');process.exit(1)}}
function save(accs){saveFile(CFG,accs)}
function load(){return loadFile(CFG)}
const WECOM_CFG=path.join(DATA,'wecom.enc.json');
let wecom=loadFile(WECOM_CFG)||{enabled:false,corpid:process.env.YDPC_WECOM_CORPID||'',agentid:process.env.YDPC_WECOM_AGENTID||'',
 secret:process.env.YDPC_WECOM_SECRET||'',touser:process.env.YDPC_WECOM_TOUSER||'@all',
 token:process.env.YDPC_WECOM_TOKEN||'',aeskey:process.env.YDPC_WECOM_AESKEY||'',cmdUsers:process.env.YDPC_WECOM_CMD_USERS||'',
dailyTime:process.env.YDPC_DAILY_TIME||'09:00',expiryHours:parseInt(process.env.YDPC_EXPIRY_HOURS||'72'),
autoRestart:process.env.YDPC_AUTO_RESTART!=='0',lastDaily:''};
if(wecom.dailyTime===undefined)wecom.dailyTime='09:00';
if(wecom.expiryHours===undefined)wecom.expiryHours=72;
if(wecom.autoRestart===undefined)wecom.autoRestart=true;
if(process.env.YDPC_WECOM_CORPID&&process.env.YDPC_WECOM_SECRET)wecom.enabled=true;
let wecomToken={value:'',exp:0};
async function wecomSend(content,touser,force){
 if((!force&&!wecom.enabled)||!wecom.corpid||!wecom.agentid||!wecom.secret)throw new Error('企业微信未配置完整');
 async function token(force){if(!force&&wecomToken.value&&wecomToken.exp>Date.now())return wecomToken.value;
  const r=await fetch('https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid='+encodeURIComponent(wecom.corpid)+'&corpsecret='+encodeURIComponent(wecom.secret),{signal:AbortSignal.timeout(10000)});
  const d=await r.json();if(d.errcode)throw new Error('获取token失败 '+d.errcode+' '+d.errmsg);
  wecomToken={value:d.access_token,exp:Date.now()+Math.max(60,(d.expires_in||7200)-300)*1000};return wecomToken.value;}
 for(let i=0;i<2;i++){const t=await token(i>0);
  const r=await fetch('https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token='+encodeURIComponent(t),
   {method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(10000),
    body:JSON.stringify({touser:touser||wecom.touser||'@all',msgtype:'text',agentid:Number(wecom.agentid),text:{content:String(content).slice(0,2000)},safe:0})});
  const d=await r.json();
  if(!d.errcode)return d;
  if((d.errcode===40014||d.errcode===42001)&&i===0)continue;
  throw new Error('发送失败 '+d.errcode+' '+d.errmsg);}}
const pushCool=new Map();
function pushEvent(type,title,detail){if(!wecom.enabled)return;
 const k=type+':'+title,now=Date.now();if(now-(pushCool.get(k)||0)<10*60*1000)return;pushCool.set(k,now);
 wecomSend('【移动云电脑保活】'+title+'\n'+detail+'\n'+new Date().toLocaleString('zh-CN',{hour12:false}))
  .then(()=>log('WECOM','推送成功 '+title)).catch(e=>log('WECOM','推送失败 '+title+': '+(e&&e.message||e)));}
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
// 状态列表必须容错：单个账号落盘形状异常（旧版数据/vms含空项等）不能让整个面板500卡加载
function statusList(){return clients.map(c=>{try{
 const acc=c.account||{},m=c.metrics||{};
 const rawVms=Array.isArray(m.vms)&&m.vms.length?m.vms:(Array.isArray(acc.vms)?acc.vms:[]);
 const st=(acc._stats&&typeof acc._stats==='object')?acc._stats:{};
 return{id:String(acc.id||''),name:String(acc.name||''),user:mask(acc.user||''),
 status:String(m.status||'unknown'),result:String(m.lastHeartbeatResult||''),
 at:String(m.lastHeartbeatTime||''),keepAlive:!(acc.features&&acc.features.keepAlive===false),
 running:!!c.workerRunning,autoBoot:!!acc.autoBoot,authMode:acc.authMode||(acc.password?'password':'sms'),
 needsSms:(!acc.password||acc.authMode==='sms')&&!(c.sohoClient&&c.sohoClient.sohoToken),
 stats:{reconnects:Number(st.reconnects)||0,autoRestarts:Number(st.autoRestarts)||0,
  lastReconnectAt:String(st.lastReconnectAt||''),lastAutoRestartAt:String(st.lastAutoRestartAt||''),
  totalOfflineSec:Number(st.totalOfflineSec)||0},
 vms:rawVms.filter(v=>v&&typeof v==='object').map(v=>({name:String(v.vmName||''),status:String(v.vmStatus||''),
  remain:String(v.remainText||''),remainHours:(typeof v.remainHours==='number'?v.remainHours:null)}))};
 }catch(e){log('PANEL','状态组装失败: '+(e&&e.message||e));
  return{id:String((c.account&&c.account.id)||''),name:String((c.account&&c.account.name)||''),
   user:mask((c.account&&c.account.user)||''),status:'unknown',result:'状态读取异常',at:'',
   keepAlive:true,running:false,autoBoot:false,authMode:'password',needsSms:false,
   stats:{reconnects:0,autoRestarts:0,lastReconnectAt:'',lastAutoRestartAt:'',totalOfflineSec:0},vms:[]};}});}
// ---- 账号操作（面板与企业微信指令共用） ----
function fail(code,msg){const e=new Error(msg);e.code=code;return e;}
function matchClients(q){q=String(q||'').trim();if(!q)return clients.slice();
 let m=clients.filter(c=>c.account.name===q||c.account.user===q);
 if(m.length)return m;
 m=clients.filter(c=>/^\d{4,}$/.test(q)&&String(c.account.user||'').endsWith(q));
 if(m.length)return m;
 return clients.filter(c=>String(c.account.name||'').includes(q));}
function findClient(q){const m=matchClients(q);
 if(m.length===1)return{c:m[0]};
 if(!m.length)return{error:'没找到账号「'+q+'」，发「账号列表」查看'};
 return{error:'「'+q+'」匹配到多个账号：'+m.map(c=>c.account.name).join('、')+'，请用备注全称或手机号后4位'};}
function accLabel(c){return (c.account.name||mask(c.account.user||''))+'('+mask(c.account.user||'')+')';}
function statusText(){const list=statusList();
 if(!list.length)return '暂无账号。发「帮助」看添加方法。';
 return list.map(a=>'【'+a.name+'】'+a.user+'\n状态：'+a.status+(a.keepAlive?'，保活开':'，保活关')+(a.running?'，保活运行中':'')+
  (a.needsSms?'\n⚠️ 登录令牌失效，发「验证码登录 手机号」补登':'')+
  (a.result?'\n'+a.result+(a.at?'（'+a.at+'）':''):'')+
  (a.vms.length?'\n'+a.vms.map(v=>'云电脑：'+(v.name||'-')+' '+v.status+(v.remain?'，剩余'+v.remain:'')).join('\n'):'\n云电脑：暂无数据')+
((a.stats.reconnects||a.stats.autoRestarts)?'\n重连 '+a.stats.reconnects+' 次，异常自动重启 '+a.stats.autoRestarts+' 次':'')).join('\n\n');}
function statsText(){const list=statusList();
if(!list.length)return '暂无账号。';
return list.map(a=>''+a.user+'\n重连次数：'+(a.stats.reconnects||0)+
(a.stats.lastReconnectAt?'（最近 '+new Date(a.stats.lastReconnectAt).toLocaleString('zh-CN',{hour12:false})+'）':'')+
'\n异常自动重启：'+(a.stats.autoRestarts||0)+' 次'+
(a.stats.lastAutoRestartAt?'（最近 '+new Date(a.stats.lastAutoRestartAt).toLocaleString('zh-CN',{hour12:false})+'）':'')+
'\n累计离线：'+Math.round((a.stats.totalOfflineSec||0)/60)+' 分钟').join('\n\n');}
function dailyReportText(){return '移动云电脑保活 每日汇报\n'+statusText()+'\n\n'+remainText();}
function listText(){if(!clients.length)return '暂无账号。发「帮助」看添加方法。';
 return '共 '+clients.length+' 个账号：\n'+statusList().map((a,i)=>(i+1)+'. '+a.name+' '+a.user+
  '（'+(a.authMode==='sms'?'验证码登录':'密码登录')+'，保活'+(a.keepAlive?'开':'关')+'，'+a.status+(a.needsSms?'，需补登':'')+'）').join('\n');}
function remainText(){const list=statusList();
 if(!list.length)return '暂无账号。';
 return list.map(a=>'【'+a.name+'】'+(a.vms.length?a.vms.map(v=>'\n'+(v.name||'云电脑')+'：'+v.status+'，剩余时长 '+(v.remain||'未知')).join(''):'\n暂无云电脑数据')).join('\n');}
function helpText(){return '移动云电脑保活指令：\n'+
 '状态 / 账号列表 / 剩余时长 / 统计 / 汇报\n'+
 '日志 [条数]（如：日志 30）\n'+
 '重启 [备注]（重启保活，不填=全部）\n'+
 '开启保活 备注 / 关闭保活 备注\n'+
 '开机 备注 / 关机 备注（关机会要确认）\n'+
 '重启云电脑 备注（要确认）\n'+
 '添加账号 手机号 密码 备注\n'+
 '验证码登录 手机号 [备注]，收到短信后回复：验证码 123456\n'+
 '删除账号 备注（要确认）\n帮助';}
function addPasswordAccount(user,password,name,src){
 user=String(user||'').trim();password=String(password||'');
 if(!/^1\d{10}$/.test(user)||!password)throw fail(400,'手机号或密码不正确');
 if(accounts.some(a=>a.user===user))throw fail(400,'该账号已存在');
 const acc={id:'acc'+Date.now().toString(36)+Math.floor(Math.random()*1e4),user,password,
  name:String(name||user).trim().slice(0,32),platform:'ydpc',features:{keepAlive:true},
  keepaliveInterval:parseInt(process.env.YDPC_INTERVAL||'600'),autoBoot:process.env.YDPC_AUTO_BOOT!=='0'};
 accounts.push(acc);save(accounts);
 log(src||'PANEL','添加账号 '+mask(user)+(PASS?'（已加密落盘）':'（未设口令，重启丢失）'));
 const c=makeClient(acc);startClient(c);return c;}
function deleteClient(c,src){const i=clients.indexOf(c);if(i<0)throw fail(404,'账号不存在');
 c.stopKeepAliveWorker&&c.stopKeepAliveWorker();
 log(src||'PANEL','删除账号 '+(c.account.name||''));
 clients.splice(i,1);const j=accounts.findIndex(a=>a.id===c.account.id);if(j>=0)accounts.splice(j,1);save(accounts);}
function setKeepAlive(c,on,src){c.account.features=c.account.features||{};
 c.account.features.keepAlive=!!on;save(accounts);
 log(src||'PANEL','['+(c.account.name||'')+'] '+(on?'开启':'关闭')+'保活');
 if(on)startClient(c);else c.stopKeepAliveWorker&&c.stopKeepAliveWorker();}
function restartKeepalive(c,src){c.stopKeepAliveWorker&&c.stopKeepAliveWorker();
 c.account.features=c.account.features||{};c.account.features.keepAlive=true;save(accounts);
 log(src||'PANEL','['+(c.account.name||'')+'] 重启保活');
 setTimeout(()=>startClient(c),300);}
async function sendSmsFor(user,name,src){
 user=String(user||'').trim();
 if(!/^1\d{10}$/.test(user))throw fail(400,'手机号不正确');
 const now=Date.now();let pend=smsPending.get(user);
 if(pend&&now-pend.lastSend<60000)throw fail(429,'发送太频繁，请60秒后再试');
 try{
  const exist=clients.find(x=>x.account.user===user);
  if(exist){await exist.sendSmsCode(user);
   smsPending.set(user,{client:exist,acc:exist.account,existing:true,lastSend:now,attempts:0,exp:now+10*60*1000});}
  else{
   if(!pend||pend.existing||pend.exp<now){
    const acc={id:'acc'+Date.now().toString(36),user,password:'',authMode:'sms',
     name:String(name||user).trim().slice(0,32),platform:'ydpc',features:{keepAlive:true},
     keepaliveInterval:parseInt(process.env.YDPC_INTERVAL||'600'),autoBoot:process.env.YDPC_AUTO_BOOT!=='0'};
    pend={client:new YdpcClient(acc,{appendLog:(s,m)=>log(s,m),saveConfig:()=>save(accounts)}),acc,existing:false,attempts:0};}
   if(name)pend.acc.name=String(name).trim().slice(0,32);
   await pend.client.sendSmsCode(user);
   pend.lastSend=now;pend.attempts=0;pend.exp=now+10*60*1000;smsPending.set(user,pend);}
  log(src||'PANEL','验证码已发送 '+mask(user));return{ok:true};
 }catch(e){if(e.code)throw e;
  log(src||'PANEL','验证码发送失败 '+mask(user)+': '+(e&&e.message||e));
  throw fail(502,'发送失败: '+(e&&e.message||e));}}
async function smsLoginFor(user,code,name,src){
 user=String(user||'').trim();code=String(code||'').trim();
 if(!/^1\d{10}$/.test(user)||!/^\d{4,8}$/.test(code))throw fail(400,'手机号或验证码不正确');
 const pend=smsPending.get(user);
 if(!pend||pend.exp<Date.now())throw fail(400,'请先发送验证码（或验证码已过期）');
 if(++pend.attempts>5){smsPending.delete(user);throw fail(429,'尝试过多，请重新发送验证码');}
 try{
  const r=await pend.client.smsRelogin(code,user);
  smsPending.delete(user);
  if(!pend.existing){
   if(name)pend.acc.name=String(name).trim().slice(0,32);
   accounts.push(pend.acc);clients.push(pend.client);save(accounts);
   log(src||'PANEL','验证码登录添加账号 '+mask(user)+(PASS?'（登录态已加密落盘）':'（未设口令，重启丢失）'));
  }else log(src||'PANEL','验证码补登成功 '+mask(user));
  pend.acc.features=pend.acc.features||{};pend.acc.features.keepAlive=true;
  save(accounts);startClient(pend.client);
  return{ok:true,vmCount:r.vmCount,client:pend.client};
 }catch(e){log(src||'PANEL','验证码登录失败 '+mask(user)+': '+(e&&e.message||e));
  throw fail(502,'登录失败: '+(e&&e.message||e));}}
function findVmTargets(q){q=String(q||'').trim();
 if(q){const byVm=[];
  for(const c of clients)for(const vm of (c.account.vms||[]))
   if(vm.vmName===q||String(vm.vmName||'').includes(q))byVm.push({c,vm});
  if(byVm.length)return{targets:byVm};}
 const f=findClient(q);if(f.error)return f;
 const vms=f.c.account.vms||[];
 return{targets:vms.length?vms.map(vm=>({c:f.c,vm})):[{c:f.c,vm:null}]};}
async function powerTargets(targets,action){
 const out=[];
 for(const{c,vm}of targets){
  const label=accLabel(c)+(vm&&vm.vmName?' '+vm.vmName:'');
  try{const r=await c.controlPower(vm?vm.userServiceId:undefined,action);
   out.push(label+'：'+((r&&r.message)||(r&&r.success===false?'失败':'成功')));
  }catch(e){out.push(label+'：失败 '+(e&&e.message||e));}}
 return out.join('\n');}
// ---- 企业微信对话指令（回调验签解密） ----
const cmdSmsPending=new Map(); // wecomUser -> {phone,name,exp}
const cmdConfirm=new Map();    // wecomUser -> {kind,label,exp,clientId,targets}
const seenMsg=new Map();
function wecomKey(){const k=Buffer.from(String(wecom.aeskey||'')+'=','base64');
 if(k.length!==32)throw new Error('EncodingAESKey不正确');return k;}
function wecomSign(timestamp,nonce,enc){
 return crypto.createHash('sha1').update([wecom.token,timestamp,nonce,enc].sort().join('')).digest('hex');}
function pkcs7Unpad(buf){const pad=buf[buf.length-1];
 if(pad<1||pad>32||pad>buf.length)throw new Error('解密填充错误');
 return buf.slice(0,buf.length-pad);}
function decryptWecom(enc){
 const key=wecomKey();
 const d=crypto.createDecipheriv('aes-256-cbc',key,key.slice(0,16));d.setAutoPadding(false);
 const plain=pkcs7Unpad(Buffer.concat([d.update(Buffer.from(enc,'base64')),d.final()]));
 const len=plain.readUInt32BE(16);
 const msg=plain.slice(20,20+len).toString('utf8');
 const receiveId=plain.slice(20+len).toString('utf8');
 if(wecom.corpid&&receiveId!==wecom.corpid)throw new Error('receiveId不匹配');
 return msg;}
function encryptWecom(msg){
 const key=wecomKey();const m=Buffer.from(msg,'utf8');
 const head=Buffer.alloc(20);crypto.randomBytes(16).copy(head);head.writeUInt32BE(m.length,16);
 let plain=Buffer.concat([head,m,Buffer.from(wecom.corpid||'','utf8')]);
 const pad=32-(plain.length%32);plain=Buffer.concat([plain,Buffer.alloc(pad,pad)]);
 const c=crypto.createCipheriv('aes-256-cbc',key,key.slice(0,16));c.setAutoPadding(false);
 return Buffer.concat([c.update(plain),c.final()]).toString('base64');}
function xmlGet(xml,tag){
 const m=new RegExp('<'+tag+'>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))</'+tag+'>').exec(xml||'');
 return m?String(m[1]!==undefined?m[1]:m[2]).trim():'';}
function xmlEsc(s){return String(s).replace(/]]>/g,'] ]>');}
function passiveReply(toUser,content,nonce){
 const ts=String(Math.floor(Date.now()/1000));nonce=nonce||crypto.randomBytes(8).toString('hex');
 const inner='<xml><ToUserName><![CDATA['+xmlEsc(toUser)+']]></ToUserName>'+
  '<FromUserName><![CDATA['+xmlEsc(wecom.corpid||'')+']]></FromUserName>'+
  '<CreateTime>'+ts+'</CreateTime><MsgType><![CDATA[text]]></MsgType>'+
  '<Content><![CDATA['+xmlEsc(String(content).slice(0,2000))+']]></Content>'+
  '<AgentID>'+Number(wecom.agentid||0)+'</AgentID></xml>';
 const enc=encryptWecom(inner);
 return '<xml><Encrypt><![CDATA['+enc+']]></Encrypt>'+
  '<MsgSignature><![CDATA['+wecomSign(ts,nonce,enc)+']]></MsgSignature>'+
  '<TimeStamp>'+ts+'</TimeStamp><Nonce><![CDATA['+nonce+']]></Nonce></xml>';}
function cmdAuthorized(user){
 let list=String(wecom.cmdUsers||'').split(/[,，\s]+/).filter(Boolean);
 if(!list.length&&wecom.touser&&wecom.touser!=='@all')
  list=String(wecom.touser).split(/[,，\s]+/).filter(Boolean);
 return list.includes(user)||list.includes('@all');}
function notifyUser(user,text){wecomSend(text,user,true)
 .catch(e=>log('WECOM-CMD','结果推送失败: '+(e&&e.message||e)));}
async function refreshRace(ms){
 await Promise.race([Promise.all(clients.map(c=>c.refreshVms?
   c.refreshVms({force:true}).catch(()=>null):null)),
  new Promise(r=>setTimeout(r,ms))]);}
async function handleWecomCommand(from,raw){
 const text=String(raw||'').trim();
 if(!cmdAuthorized(from)){
  log('WECOM-CMD','未授权用户尝试指令 '+from);
  return '你不在允许指令名单里。请在保活面板「企业微信推送」里把你的UserID（'+from+'）填到「允许指令用户」后重试。';}
 const cmdName=(text.split(/\s+/)[0]||'').slice(0,16);
 log('WECOM-CMD',from+' 指令 '+(/^\d{4,8}$/.test(cmdName)?'验证码':cmdName));
 let m;
 if(/^(帮助|help|菜单|指令)$/i.test(text))return helpText();
 if(/^(状态|status)$/i.test(text)){await refreshRace(2500);return statusText();}
 if(/^(账号列表|列表|账号)$/.test(text))return listText();
 if(/^(剩余时长|时长|剩余)$/.test(text)){await refreshRace(3500);return remainText();}
if(/^(统计|重连统计|重连次数)$/.test(text))return statsText();
if(/^(汇报|日报|每日汇报)$/.test(text)){await refreshRace(2500);return dailyReportText();}
 if(m=/^日志(?:\s+(\d{1,3}))?$/.exec(text)){
  const n=Math.min(50,Math.max(1,parseInt(m[1]||'20')));
  const s=logs.slice(-n).join('\n')||'暂无日志';
  return s.length>1900?'…'+s.slice(-1900):s;}
 if(m=/^重启(?:保活)?(?:\s+(.+))?$/.exec(text)&&!/^重启云电脑/.test(text)){
  const q=(m[1]||'').trim();
  if(!q||q==='全部'){if(!clients.length)return '暂无账号。';
   clients.forEach(c=>restartKeepalive(c,'WECOM-CMD'));
   return '已重启全部 '+clients.length+' 个账号的保活，稍后发「状态」查看。';}
  const f=findClient(q);if(f.error)return f.error;
  restartKeepalive(f.c,'WECOM-CMD');
  return '已重启 '+accLabel(f.c)+' 的保活，稍后发「状态」查看。';}
 if(m=/^(开启保活|关闭保活|保活开|保活关)(?:\s+(.+))?$/.exec(text)){
  const on=/开启|保活开/.test(m[1]);const q=(m[2]||'').trim();
  if(!q&&clients.length!==1)return '请带备注，如：'+m[1]+' 主号（发「账号列表」查看）';
  const f=findClient(q);if(f.error)return f.error;
  setKeepAlive(f.c,on,'WECOM-CMD');
  return accLabel(f.c)+' 保活已'+(on?'开启':'关闭')+'。';}
 if(m=/^开机(?:\s+(.+))?$/.exec(text)){
  const q=(m[1]||'').trim();
  if(!q&&clients.length!==1)return '请带备注，如：开机 主号';
  const f=findVmTargets(q);if(f.error)return f.error;
  f.targets.forEach(({c})=>{c.account.features=c.account.features||{};
   if(c.account.features.keepAlive===false){c.account.features.keepAlive=true;save(accounts);}});
  powerTargets(f.targets,'poweron').then(r=>{
   f.targets.forEach(({c})=>startClient(c));
   notifyUser(from,'开机结果：\n'+r);});
  return '正在开机：'+f.targets.map(({c,vm})=>accLabel(c)+(vm&&vm.vmName?' '+vm.vmName:'')).join('、')+'，结果稍后推送。';}
 if(m=/^(关机|重启云电脑)(?:\s+(.+))?$/.exec(text)){
  const kind=m[1]==='关机'?'shutdown':'reboot';const q=(m[2]||'').trim();
  if(!q&&clients.length!==1)return '请带备注，如：'+m[1]+' 主号';
  const f=findVmTargets(q);if(f.error)return f.error;
  const label=f.targets.map(({c,vm})=>accLabel(c)+(vm&&vm.vmName?' '+vm.vmName:'')).join('、');
  cmdConfirm.set(from,{kind,label,targets:f.targets,exp:Date.now()+2*60*1000});
  return '确认要'+m[1]+' '+label+' 吗？2分钟内回复「确认'+m[1]+'」执行。'+
   (kind==='shutdown'?'\n关机后会同时关闭该账号保活，防止自动开机；需要时发「开启保活 备注」。':'');}
 if(m=/^添加(?:账号)?\s+(\S+)\s+(\S+)(?:\s+(.+))?$/.exec(text)){
  try{const c=addPasswordAccount(m[1],m[2],(m[3]||'').trim(),'WECOM-CMD');
   return '已添加 '+accLabel(c)+'，正在登录保活，稍后发「状态」查看。\n⚠️ 密码已留在聊天记录里，建议长按删除这条消息。';
  }catch(e){return e.message;}}
 if(/^添加/.test(text))return '格式：添加账号 手机号 密码 备注\n如：添加账号 13800000000 你的和家亲密码 主号';
 if(m=/^(?:验证码登录|发送验证码|补登)\s+(1\d{10})(?:\s+(.+))?$/.exec(text)){
  const phone=m[1],name=(m[2]||'').trim();
  cmdSmsPending.set(from,{phone,name,exp:Date.now()+10*60*1000});
  sendSmsFor(phone,name,'WECOM-CMD')
   .then(()=>notifyUser(from,'验证码已发送到 '+mask(phone)+'，请回复：验证码 123456'))
   .catch(e=>{cmdSmsPending.delete(from);notifyUser(from,'验证码发送失败：'+e.message);});
  return '正在发送验证码到 '+mask(phone)+' …';}
 if(m=/^(?:验证码|登录)\s*(\d{4,8})$/.exec(text)||(m=/^(\d{4,8})$/.exec(text))){
  const pend=cmdSmsPending.get(from);
  if(!pend||pend.exp<Date.now())return '没有待验证的手机号。先发：验证码登录 手机号';
  smsLoginFor(pend.phone,m[1],pend.name,'WECOM-CMD')
   .then(r=>{cmdSmsPending.delete(from);
    notifyUser(from,'验证码登录成功：'+accLabel(r.client)+'，已开始保活（云电脑 '+(r.vmCount||0)+' 台）。');})
   .catch(e=>notifyUser(from,'验证码登录失败：'+e.message+'\n可重新回复验证码，或重新发「验证码登录 手机号」。'));
  return '正在用验证码登录 '+mask(pend.phone)+' …';}
 if(m=/^删除(?:账号)?(?:\s+(.+))?$/.exec(text)){
  const q=(m[1]||'').trim();
  if(!q)return '请带备注，如：删除账号 主号';
  const f=findClient(q);if(f.error)return f.error;
  cmdConfirm.set(from,{kind:'delete',label:accLabel(f.c),clientId:f.c.account.id,exp:Date.now()+2*60*1000});
  return '确认删除账号 '+accLabel(f.c)+' 吗？2分钟内回复「确认删除」执行（只删保活记录，不影响云电脑本身）。';}
 if(m=/^确认(删除|关机|重启云电脑)$/.exec(text)){
  const pend=cmdConfirm.get(from);
  const kind=m[1]==='删除'?'delete':(m[1]==='关机'?'shutdown':'reboot');
  if(!pend||pend.kind!==kind||pend.exp<Date.now())
   return '没有待确认的'+m[1]+'操作，或已过期。请重新发指令。';
  cmdConfirm.delete(from);
  if(kind==='delete'){
   const c=clients.find(x=>x.account.id===pend.clientId);
   if(!c)return '账号已不存在。';
   deleteClient(c,'WECOM-CMD');return '已删除账号 '+pend.label+'。';}
  if(kind==='shutdown')pend.targets.forEach(({c})=>{
   c.account.features=c.account.features||{};c.account.features.keepAlive=false;
   c.stopKeepAliveWorker&&c.stopKeepAliveWorker();save(accounts);});
  powerTargets(pend.targets,kind)
   .then(r=>notifyUser(from,(kind==='shutdown'?'关机':'重启云电脑')+'结果：\n'+r));
  return '正在'+m[1]+' '+pend.label+'，结果稍后推送。';}
 return '没看懂这个指令。\n\n'+helpText();}
function rawBody(req,limit){return new Promise((res,rej)=>{let n=0;const ch=[];
 req.on('data',d=>{n+=d.length;if(n>(limit||65536)){rej(new Error('too large'));req.destroy();}
  else ch.push(d);});
 req.on('end',()=>res(Buffer.concat(ch).toString('utf8')));req.on('error',rej);});}
async function handleWecomCallback(req,res,urlObj){
 const q=urlObj.searchParams;
 const sig=q.get('msg_signature')||'',ts=q.get('timestamp')||'',nonce=q.get('nonce')||'';
 if(!wecom.token||!wecom.aeskey){
  res.writeHead(503,{'Content-Type':'text/plain; charset=utf-8'});
  return res.end('企业微信对话指令未配置 Token/EncodingAESKey（在保活面板填写）');}
 if(req.method==='GET'){
  const echo=q.get('echostr')||'';
  if(!echo||wecomSign(ts,nonce,echo)!==sig){
   res.writeHead(403,{'Content-Type':'text/plain'});return res.end('signature error');}
  try{const plain=decryptWecom(echo);
   log('WECOM-CMD','回调地址验证成功');
   res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'});return res.end(plain);
  }catch(e){log('WECOM-CMD','回调验证解密失败: '+e.message);
   res.writeHead(403,{'Content-Type':'text/plain'});return res.end('decrypt error');}}
 if(req.method!=='POST'){res.writeHead(405);return res.end();}
 const xml=await rawBody(req);
 const enc=xmlGet(xml,'Encrypt');
 if(!enc||wecomSign(ts,nonce,enc)!==sig){
  log('WECOM-CMD','回调验签失败');
  res.writeHead(403,{'Content-Type':'text/plain'});return res.end('signature error');}
 let inner;
 try{inner=decryptWecom(enc);}
 catch(e){log('WECOM-CMD','回调解密失败: '+e.message);
  res.writeHead(403,{'Content-Type':'text/plain'});return res.end('decrypt error');}
 const from=xmlGet(inner,'FromUserName'),msgType=xmlGet(inner,'MsgType'),
  content=xmlGet(inner,'Content'),msgId=xmlGet(inner,'MsgId'),
  agentId=xmlGet(inner,'AgentID');
 if(wecom.agentid&&agentId&&String(agentId)!==String(wecom.agentid)){
  res.writeHead(200,{'Content-Type':'text/plain'});return res.end('success');}
 const dedupKey=msgId||crypto.createHash('sha256').update(from+content+xmlGet(inner,'CreateTime')).digest('hex');
 if(seenMsg.has(dedupKey)){res.writeHead(200,{'Content-Type':'text/plain'});return res.end('success');}
 seenMsg.set(dedupKey,Date.now());
 if(seenMsg.size>500)for(const[k,v]of seenMsg)if(Date.now()-v>3600*1000)seenMsg.delete(k);
 let reply;
 if(msgType!=='text')reply='只支持文字指令。\n\n'+helpText();
 else reply=await handleWecomCommand(from,content);
 res.writeHead(200,{'Content-Type':'text/xml; charset=utf-8'});
 return res.end(passiveReply(from,reply,nonce));}
const PAGE=`<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>移动云电脑保活</title>
<style>
*{box-sizing:border-box}body{font-family:system-ui,sans-serif;margin:12px;background:#111;color:#eee;font-size:14px}
h1{font-size:17px;margin:4px 0 10px}
.card{background:#1d1d1d;border:1px solid #333;border-radius:10px;padding:10px;margin:8px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:8px}
.grid .card{margin:0;display:flex;flex-direction:column;gap:4px}
.acc-head{display:flex;align-items:center;gap:6px}
.acc-head b{font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dot{width:9px;height:9px;border-radius:50%;flex:none}
.dot.on{background:#4ade80}.dot.off{background:#f87171}.dot.paused{background:#facc15}
.badge{margin-left:auto;font-size:11px;padding:1px 7px;border-radius:99px;background:#2a2a2a;color:#bbb;flex:none}
.acc-meta{color:#aaa;font-size:12px;line-height:1.5;word-break:break-all}
.acc-ops{display:flex;align-items:center;gap:4px;margin-top:auto;padding-top:6px;border-top:1px solid #2c2c2c;flex-wrap:wrap}
.acc-ops button{padding:4px 9px;font-size:12px}
.acc-ops .del{margin-left:auto;color:#f87171}
.switch{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:#ccc;cursor:pointer}
input,button{padding:6px 8px;border-radius:6px;border:1px solid #444;background:#222;color:#eee;margin:2px;font-size:13px}
button{cursor:pointer}button:active{background:#333}
.on{color:#4ade80}.off{color:#f87171}.warn{color:#facc15;font-size:12px}
pre{white-space:pre-wrap;font-size:12px;max-height:260px;overflow:auto;margin:6px 0 0}
small{color:#999}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:8px}
.cols .card{margin:0}
@media(max-width:560px){.grid{grid-template-columns:1fr 1fr}body{margin:8px}}
@media(max-width:380px){.grid{grid-template-columns:1fr}}
</style></head><body><h1>移动云电脑保活</h1><div id="app">加载中…</div>
<script>
let csrf='',loadFailed=false,retryTimer=null;
async function api(p,m,b){let ctl=null,timer=null;
 try{if(typeof AbortController!=='undefined'){ctl=new AbortController();
  timer=setTimeout(()=>ctl.abort(),8000);}}catch(e){}
 try{const r=await fetch(p,{method:m||'GET',headers:{'Content-Type':'application/json','X-CSRF':csrf},
  body:b?JSON.stringify(b):undefined,signal:ctl?ctl.signal:undefined});
  const d=await r.json().catch(()=>({}));if(d.csrf)csrf=d.csrf;return[r.status,d];}
 finally{if(timer)clearTimeout(timer);}}
function showLoadError(msg){loadFailed=true;
 document.getElementById('app').innerHTML='<div class="card"><p class="off">面板加载失败：'+esc(msg)+'</p>'+
 '<p><small>服务可能正在重启，几秒后自动重试；也可以点下面按钮立即重试。</small></p>'+
 '<button onclick="render()">立即重试</button></div>';
 if(retryTimer)clearTimeout(retryTimer);
 retryTimer=setTimeout(()=>{if(loadFailed)render();},3000);}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function render(){try{await renderInner();loadFailed=false;
 if(retryTimer){clearTimeout(retryTimer);retryTimer=null;}}
 catch(e){showLoadError(e&&e.name==='AbortError'?'请求超时':((e&&e.message)||'网络错误'));}}
async function renderInner(){const[code,d]=await api('/api/status');
 if(code===401){document.getElementById('app').innerHTML='<div class="card"><p>请输入面板密码</p>'+
  '<input id="pw" type="password" placeholder="访问密码"><button onclick="login()">登录</button></div>';return;}
 if(code!==200||!d||!Array.isArray(d.accounts))
  throw new Error((d&&d.error)||('状态接口异常 HTTP '+code));
 let h='<div class="grid">';
 for(const a of d.accounts){
  const dot=a.status==='online'?'on':(a.status==='paused'?'paused':'off');
  h+='<div class="card"><div class="acc-head"><span class="dot '+dot+'"></span><b>'+esc(a.name)+'</b>'+
   '<span class="badge">'+esc(a.status)+'</span></div>'+
   '<div class="acc-meta">'+esc(a.user)+' · '+(a.authMode==='sms'?'验证码':'密码')+'登录'+
   (a.vms.length?a.vms.map(v=>'<br>'+esc(v.name||'云电脑')+' '+esc(v.status)+(v.remain?' · 剩余'+esc(v.remain):'')).join(''):'<br>云电脑：暂无数据')+
   (a.result?'<br>'+esc(a.result)+(a.at?' '+esc(a.at):''):'')+
   ((a.stats&&(a.stats.reconnects||a.stats.autoRestarts))?'<br>重连'+a.stats.reconnects+'次 · 自动重启'+a.stats.autoRestarts+'次':'')+'</div>'+
   (a.needsSms?'<div class="warn">登录态失效，需验证码补登</div>':'')+
   '<div class="acc-ops"><label class="switch"><input type="checkbox" '+(a.keepAlive?'checked':'')+
   ' onchange="toggle(\\''+a.id+'\\',this.checked)">保活</label>'+
   '<button onclick="restartAcc(\\''+a.id+'\\')">重启</button>'+
   '<button onclick="powerAcc(\\''+a.id+'\\',\\'poweron\\')">开机</button>'+
   '<button onclick="powerAcc(\\''+a.id+'\\',\\'shutdown\\')">关机</button>'+
   '<button class="del" onclick="del(\\''+a.id+'\\')">删除</button></div></div>';}
 h+='</div>';
 if(!d.accounts.length)h+='<div class="card">暂无账号，下面添加</div>';
 h+='<div class="cols"><div class="card"><b>验证码登录</b> <small>无需密码，登录态加密保存；失效后在面板重新收码补登</small><br>'+
  '<input id="su" placeholder="手机号"><input id="sn" placeholder="备注（可选）">'+
  '<button id="sendBtn" onclick="sendSms()">发送验证码</button><br>'+
  '<input id="sc" placeholder="短信验证码" inputmode="numeric"><button onclick="smsLogin()">验证码登录并保活</button></div>';
 h+='<div class="card"><b>密码添加账号</b><br><input id="u" placeholder="手机号"><input id="p" type="password" placeholder="和家亲密码">'+
  '<input id="n" placeholder="备注"><button onclick="add()">添加并保活</button></div></div>';
 const w=d.wecom||{};
 h+='<div class="card"><b>企业微信推送</b> <small>令牌失效/离线/恢复时推送；Secret加密保存不回显</small><br>'+
  '<label><input id="we" type="checkbox" '+(w.enabled?'checked':'')+'> 启用</label><br>'+
  '<input id="wc" placeholder="企业ID corpid" value="'+esc(w.corpid||'')+'">'+
  '<input id="wa" placeholder="AgentId" value="'+esc(w.agentid||'')+'"><br>'+
  '<input id="ws" type="password" placeholder="Secret'+(w.hasSecret?'（已设置，留空不改）':'')+'">'+
  '<input id="wt" placeholder="接收人 touser，默认@all" value="'+esc(w.touser||'@all')+'"><br>'+
  '<small>对话指令（可选）：企业微信后台「接收消息」填回调地址 https://你的域名/wecom/callback（需反代HTTPS到本机18767），把那里的Token和EncodingAESKey填下面；允许指令用户填你的UserID，多个逗号分隔，不填则指令一律拒绝</small><br>'+
  '<input id="wtk" type="password" placeholder="回调Token'+(w.hasToken?'（已设置，留空不改）':'')+'">'+
  '<input id="wae" type="password" placeholder="EncodingAESKey 43位'+(w.hasAesKey?'（已设置，留空不改）':'')+'"><br>'+
  '<input id="wcu" placeholder="允许指令用户 UserID" value="'+esc(w.cmdUsers||'')+'"><br>'+
'<small>到期提醒：剩余时长低于设定小时数时推送（72/24/6/1小时各提醒一次）；每日汇报：到点推送状态+剩余时长，留空关闭；异常自动重启：保活开着却离线超过10分钟自动重启保活</small><br>'+
'<label>每日汇报 <input id="wdt" type="time" value="'+esc(w.dailyTime||'')+'"></label>'+
'<label>到期提醒≤<input id="weh" type="number" min="1" max="720" style="width:64px" value="'+esc(w.expiryHours==null?72:w.expiryHours)+'">小时</label>'+
'<label><input id="war" type="checkbox" '+(w.autoRestart===false?'':'checked')+'> 异常自动重启</label><br>'+
  '<button onclick="wecomSave()">保存推送配置</button><button onclick="wecomTest()">发送测试推送</button></div>';
 h+='<div class="card"><b>日志</b><pre id="logs"></pre></div>';
 h+='<button onclick="logout()">退出登录</button>';
 document.getElementById('app').innerHTML=h;
 try{const[,l]=await api('/api/logs');const el=document.getElementById('logs');
  if(el)el.textContent=((l&&l.logs)||[]).join('\\n');}catch(e){}}
async function login(){const[code]=await api('/api/login','POST',{password:document.getElementById('pw').value});
 if(code!==200)alert('密码错误');render();}
async function logout(){await api('/api/logout','POST',{});csrf='';render();}
async function toggle(id,on){await api('/api/toggle','POST',{id:id,on:on});render();}
async function restartAcc(id){const[code,d]=await api('/api/restart','POST',{id:id});
 alert(code===200?'已重启保活':(d.error||'失败'));render();}
async function powerAcc(id,action){
 if(action==='shutdown'&&!confirm('关机后会同时关闭保活防自动开机，确认关机？'))return;
 const[code,d]=await api('/api/power','POST',{id:id,action:action});
 alert(code===200?(action==='poweron'?'开机指令已下发':'关机指令已下发'):(d.error||'失败'));render();}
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
function wecomBody(){return{enabled:document.getElementById('we').checked,corpid:document.getElementById('wc').value.trim(),
 agentid:document.getElementById('wa').value.trim(),secret:document.getElementById('ws').value.trim(),
 touser:document.getElementById('wt').value.trim()||'@all',
 token:document.getElementById('wtk').value.trim(),aeskey:document.getElementById('wae').value.trim(),
 cmdUsers:document.getElementById('wcu').value.trim(),dailyTime:document.getElementById('wdt').value,
 expiryHours:parseInt(document.getElementById('weh').value||'72'),autoRestart:document.getElementById('war').checked};}
async function wecomSave(){const[code,d]=await api('/api/wecom/save','POST',wecomBody());
 alert(code===200?'推送配置已保存':(d.error||'保存失败'));render();}
async function wecomTest(){const[code,d]=await api('/api/wecom/test','POST',wecomBody());
 alert(code===200?'测试推送已发送，看企业微信':(d.error||'发送失败'));}
async function add(){const[code,d]=await api('/api/accounts','POST',{user:document.getElementById('u').value,
 password:document.getElementById('p').value,name:document.getElementById('n').value});
 if(code!==200)alert(d.error||'添加失败');render();}
render();setInterval(()=>{if((csrf||loadFailed)&&!(document.activeElement&&document.activeElement.tagName==='INPUT'))render();},10000);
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
  const urlObj=new URL(req.url,'http://localhost');
  const url=urlObj.pathname;
  // 企业微信回调：靠Token验签+AES解密鉴权，公网域名反代进来也要放行（不走Host白名单）
  if(url==='/wecom/callback')return await handleWecomCallback(req,res,urlObj);
  if(!hostAllowed(req.headers.host))return json(res,403,{error:'仅局域网/本机访问'});
  if(req.method==='POST'&&req.headers.origin&&!hostAllowed(String(req.headers.origin).replace(/^https?:\/\//,'')))
   return json(res,403,{error:'来源不允许'});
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
  if(req.method==='GET'&&url==='/api/status')return json(res,200,{accounts:statusList(),csrf:sess.csrf,wecom:{enabled:!!wecom.enabled,corpid:wecom.corpid||'',agentid:wecom.agentid||'',touser:wecom.touser||'@all',hasSecret:!!wecom.secret,hasToken:!!wecom.token,hasAesKey:!!wecom.aeskey,cmdUsers:wecom.cmdUsers||'',dailyTime:wecom.dailyTime||'',expiryHours:wecom.expiryHours==null?72:wecom.expiryHours,autoRestart:wecom.autoRestart!==false}});
  if(req.method==='GET'&&url==='/api/logs')return json(res,200,{logs:logs.slice(-200)});
  if(req.method==='POST'){
   if(req.headers['x-csrf']!==sess.csrf)return json(res,403,{error:'CSRF校验失败'});
   const b=await body(req);
   if(url==='/api/logout'){sessions.delete(sess.token);
    res.setHeader('Set-Cookie','ydpc_sess=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return json(res,200,{ok:true});}
   if(url==='/api/toggle'){const c=clients.find(x=>x.account.id===b.id);
    if(!c)return json(res,404,{error:'账号不存在'});
    setKeepAlive(c,!!b.on,'PANEL');
    return json(res,200,{ok:true});}
   if(url==='/api/restart'){const c=clients.find(x=>x.account.id===b.id);
    if(!c)return json(res,404,{error:'账号不存在'});
    restartKeepalive(c,'PANEL');return json(res,200,{ok:true});}
   if(url==='/api/power'){const c=clients.find(x=>x.account.id===b.id);
    if(!c)return json(res,404,{error:'账号不存在'});
    if(!['poweron','shutdown','reboot'].includes(b.action))
     return json(res,400,{error:'action不正确'});
    const vms=c.account.vms||[];
    const targets=vms.length?vms.map(vm=>({c,vm})):[{c,vm:null}];
    if(b.action==='shutdown'){c.account.features=c.account.features||{};
     c.account.features.keepAlive=false;c.stopKeepAliveWorker&&c.stopKeepAliveWorker();save(accounts);}
    if(b.action==='poweron'){c.account.features=c.account.features||{};
     c.account.features.keepAlive=true;save(accounts);}
    powerTargets(targets,b.action).then(r=>{log('PANEL','电源操作 '+b.action+' '+(c.account.name||'')+': '+r);
     if(b.action==='poweron')startClient(c);})
     .catch(e=>log('PANEL','电源操作失败: '+(e&&e.message||e)));
    return json(res,200,{ok:true});}
   if(url==='/api/sms/send'){
    try{await sendSmsFor(b.user,b.name,'PANEL');return json(res,200,{ok:true});}
    catch(e){return json(res,e.code||502,{error:e.message});}}
   if(url==='/api/sms/login'){
    try{const r=await smsLoginFor(b.user,b.code,b.name,'PANEL');
     return json(res,200,{ok:true,vmCount:r.vmCount});}
    catch(e){return json(res,e.code||502,{error:e.message});}}
   if(url==='/api/wecom/save'||url==='/api/wecom/test'){
    const next={enabled:!!b.enabled,corpid:String(b.corpid||'').trim(),agentid:String(b.agentid||'').trim(),
     secret:String(b.secret||'').trim()||wecom.secret||'',touser:String(b.touser||'@all').trim()||'@all',
     token:String(b.token||'').trim()||wecom.token||'',aeskey:String(b.aeskey||'').trim()||wecom.aeskey||'',
     cmdUsers:String(b.cmdUsers||'').trim(),
dailyTime:String(b.dailyTime==null?(wecom.dailyTime||''):b.dailyTime).trim(),
expiryHours:parseInt(b.expiryHours==null?(wecom.expiryHours==null?72:wecom.expiryHours):b.expiryHours),
autoRestart:b.autoRestart==null?wecom.autoRestart!==false:!!b.autoRestart,
lastDaily:wecom.lastDaily||''};
if(next.dailyTime&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(next.dailyTime))
return json(res,400,{error:'每日汇报时间格式不对（HH:MM，留空关闭）'});
if(!(next.expiryHours>=1&&next.expiryHours<=720))
return json(res,400,{error:'到期提醒小时数应在1-720之间'});
    if((next.token||next.aeskey)&&(!next.token||!next.aeskey))
     return json(res,400,{error:'对话指令需要同时填回调Token和EncodingAESKey'});
    if(next.aeskey&&!/^[A-Za-z0-9+/]{43}$/.test(next.aeskey))
     return json(res,400,{error:'EncodingAESKey应为43位字符'});
    if(next.token&&!next.cmdUsers&&(!next.touser||next.touser==='@all'))
     return json(res,400,{error:'对话指令需填「允许指令用户」（你的企业微信UserID），否则指令会被拒绝'});
    if(next.enabled&&(!next.corpid||!/^\d+$/.test(next.agentid)||!next.secret))
     return json(res,400,{error:'企业ID、AgentId（数字）、Secret都要填'});
    wecom=next;wecomToken={value:'',exp:0};saveFile(WECOM_CFG,wecom);
    log('WECOM','推送配置已保存 enabled='+wecom.enabled+(PASS?'（加密落盘）':'（未设口令，重启丢失）'));
    if(url==='/api/wecom/save')return json(res,200,{ok:true});
    try{await wecomSend('【移动云电脑保活】测试推送\n企业微信推送配置成功，令牌失效/离线/恢复会推到这里。');
     log('WECOM','测试推送成功');return json(res,200,{ok:true});}
    catch(e){log('WECOM','测试推送失败: '+(e&&e.message||e));return json(res,502,{error:String(e&&e.message||e)});}}
   if(url==='/api/accounts'){
    try{addPasswordAccount(b.user,b.password,b.name,'PANEL');return json(res,200,{ok:true});}
    catch(e){return json(res,e.code||400,{error:e.message});}}
   if(url==='/api/accounts/delete'){const c=clients.find(x=>x.account.id===b.id);
    if(!c)return json(res,404,{error:'账号不存在'});
    deleteClient(c,'PANEL');
    return json(res,200,{ok:true});}
  }
  return json(res,404,{error:'not found'});
 }catch(e){return json(res,500,{error:String(e&&e.message||e)});}
});
// 状态巡检：离线/恢复/令牌失效推送、到期提醒、每日汇报、异常自动重启、重连统计
const prevState=new Map();let watchFirst=true;
const expiryNotified=new Set();
const WATCH_MS=parseInt(process.env.YDPC_WATCH_MS||'30000');
const AUTO_RESTART_MS=Math.max(0,parseFloat(process.env.YDPC_AUTO_RESTART_MIN||'10'))*60*1000;
function accStats(c){c.account._stats=c.account._stats||
{reconnects:0,autoRestarts:0,lastReconnectAt:'',lastAutoRestartAt:'',totalOfflineSec:0};
return c.account._stats;}
function parseRemainHours(vm){
if(typeof vm.remainHours==='number'&&vm.remainHours>0)return vm.remainHours;
const t=String(vm.remain||'');
if(t.includes('永久'))return Infinity;
let m=/([\d.]+)\s*天/.exec(t);if(m)return parseFloat(m[1])*24;
m=/([\d.]+)\s*小时/.exec(t);if(m)return parseFloat(m[1]);
m=/([\d.]+)\s*分钟/.exec(t);if(m)return parseFloat(m[1])/60;
if(t.includes('0小时')||t.includes('耗尽')||t.includes('用完'))return 0;
return null;}
function watchTick(){
const now=Date.now();
// 每日状态汇报（到点推一次，lastDaily落盘防重启重复）
if(wecom.enabled&&wecom.dailyTime){
const d=new Date();
const hm=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
const today=d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate();
if(hm===wecom.dailyTime&&wecom.lastDaily!==today){
wecom.lastDaily=today;saveFile(WECOM_CFG,wecom);
wecomSend(dailyReportText()).then(()=>log('WECOM','每日汇报已推送'))
.catch(e=>log('WECOM','每日汇报推送失败: '+(e&&e.message||e)));}}
const byId=new Map(statusList().map(a=>[a.id,a]));
for(const c of clients){
const a=byId.get(c.account.id);if(!a)continue;
const label=(a.name||a.user);const st=accStats(c);
const prev=prevState.get(a.id)||{online:null,needsSms:false,offlineSince:0,lastAutoRestart:0,workerDeadSince:0};
const cur={online:a.status==='online',needsSms:!!a.needsSms,
offlineSince:prev.offlineSince,lastAutoRestart:prev.lastAutoRestart,workerDeadSince:prev.workerDeadSince};
if(!cur.online&&!cur.offlineSince)cur.offlineSince=now;
if(cur.online)cur.offlineSince=0;
if(a.keepAlive&&!a.running&&!cur.workerDeadSince)cur.workerDeadSince=now;
if(a.running||!a.keepAlive)cur.workerDeadSince=0;
prevState.set(a.id,cur);
// 到期提醒（首轮也查；72/24/6/1小时各一次，时长恢复后重置）
const thresholds=[...new Set([wecom.expiryHours==null?72:wecom.expiryHours,24,6,1]
.filter(x=>x>0))].sort((x,y)=>y-x);
for(const vm of a.vms){
const rh=parseRemainHours(vm);if(rh===null)continue;
const base=a.id+':'+(vm.name||'');
if(rh===Infinity){for(const k of[...expiryNotified])if(k.startsWith(base))expiryNotified.delete(k);continue;}
if(rh<=0){if(!expiryNotified.has(base+':0')){expiryNotified.add(base+':0');
pushEvent('expiry0',label+' 时长已耗尽',(vm.name||'云电脑')+' 剩余时长为0，可能已被关机/停用，请尽快续费或查看');}
continue;}
const crossed=thresholds.filter(th=>rh<=th);
for(const th of thresholds)if(rh>th)expiryNotified.delete(base+':'+th);
if(crossed.length){const th=Math.min(...crossed);
if(!expiryNotified.has(base+':'+th)){crossed.forEach(x=>expiryNotified.add(base+':'+x));
pushEvent('expiry'+th,label+' 即将到期',(vm.name||'云电脑')+' 剩余时长约 '+Math.round(rh*10)/10+
' 小时（低于'+th+'小时提醒线），请留意续费/套餐');}}}
if(watchFirst||prev.online===null)continue;
if(cur.needsSms&&!prev.needsSms)
pushEvent('token',label+' 登录令牌失效','请打开保活面板或在企业微信发「验证码登录 手机号」补登');
else if(prev.online&&!cur.online)
pushEvent('offline',label+' 云电脑离线','保活状态变为 '+a.status+(a.result?'，'+a.result:''));
else if(!prev.online&&cur.online){
st.reconnects=(st.reconnects||0)+1;st.lastReconnectAt=new Date(now).toISOString();
if(prev.offlineSince)st.totalOfflineSec=(st.totalOfflineSec||0)+Math.round((now-prev.offlineSince)/1000);
save(accounts);
pushEvent('online',label+' 已恢复在线','保活恢复正常（累计重连 '+st.reconnects+' 次）');}
// 异常自动重启：保活开着却离线过久，或保活进程没在跑
if(wecom.autoRestart!==false&&a.keepAlive&&!cur.needsSms&&
now-cur.lastAutoRestart>=30*60*1000&&
((!cur.online&&cur.offlineSince&&now-cur.offlineSince>=AUTO_RESTART_MS)||
(cur.workerDeadSince&&now-cur.workerDeadSince>=Math.max(AUTO_RESTART_MS,2*60*1000)))){
cur.lastAutoRestart=now;st.autoRestarts=(st.autoRestarts||0)+1;
st.lastAutoRestartAt=new Date(now).toISOString();save(accounts);
log('AUTO','['+label+'] 异常自动重启保活（第'+st.autoRestarts+'次，状态 '+a.status+'）');
restartKeepalive(c,'AUTO');
pushEvent('autorestart',label+' 异常自动重启','离线/保活进程异常，已自动重启保活（累计 '+st.autoRestarts+' 次）');}
}
watchFirst=false;}
setInterval(watchTick,WATCH_MS);
if(!PANEL_PASS)log('WARN','未设 YDPC_PANEL_PASSWORD/YDPC_PASSPHRASE，面板无法登录');
server.listen(PORT,BIND,()=>log('PANEL','面板 http://'+BIND+':'+PORT+'（局域网用本机IP:'+PORT+' 访问，访问密码保护；勿做公网端口转发）'));
(async()=>{for(const c of clients)await startClient(c);
 log('START','保活已启动，账号数 '+clients.length);})();
process.on('SIGTERM',()=>{clients.forEach(c=>c.stopKeepAliveWorker&&c.stopKeepAliveWorker());process.exit(0)});
