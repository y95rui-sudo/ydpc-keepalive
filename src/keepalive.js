#!/usr/bin/env node
// 移动云电脑保活（独立精简版）：纯本地、只绑127、凭证口令加密
const fs=require('fs'),path=require('path'),crypto=require('crypto'),http=require('http');
const {YdpcClient}=require('./ydpc/ydpc_client');
const DATA=process.env.YDPC_DATA_DIR||path.join(__dirname,'..','data');
fs.mkdirSync(DATA,{recursive:true,mode:0o700});
const CFG=path.join(DATA,'accounts.enc.json');
const PASS=process.env.YDPC_PASSPHRASE||'';
function key(){return crypto.scryptSync(PASS,'ydpc-keepalive-v1',32)}
function save(accs){if(!PASS)return;const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key(),iv);
 const enc=Buffer.concat([c.update(JSON.stringify(accs),'utf8'),c.final()]);
 fs.writeFileSync(CFG,JSON.stringify({iv:iv.toString('base64'),tag:c.getAuthTag().toString('base64'),data:enc.toString('base64')}),{mode:0o600});}
function load(){try{if(!PASS||!fs.existsSync(CFG))return null;const o=JSON.parse(fs.readFileSync(CFG,'utf8'));
 const d=crypto.createDecipheriv('aes-256-gcm',key(),Buffer.from(o.iv,'base64'));d.setAuthTag(Buffer.from(o.tag,'base64'));
 return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data,'base64')),d.final()]).toString('utf8'));}catch(e){console.error('配置解密失败，检查YDPC_PASSPHRASE');process.exit(1)}}
// 账号来源：环境变量 YDPC_ACCOUNTS="手机号:密码:备注,手机号2:密码2" 首次导入后加密落盘，之后可删环境变量
let accounts=load();
if(!accounts){const raw=process.env.YDPC_ACCOUNTS||'';
 accounts=raw.split(',').filter(Boolean).map((s,i)=>{const[user,password,name]=s.split(':');
  return{id:'acc'+i,user:user.trim(),password:(password||'').trim(),name:(name||user).trim(),platform:'ydpc',
   features:{keepAlive:true},keepaliveInterval:parseInt(process.env.YDPC_INTERVAL||'600'),autoBoot:process.env.YDPC_AUTO_BOOT!=='0'};});
 if(!accounts.length){console.error('未配置账号：设置 YDPC_ACCOUNTS=手机号:密码:备注');process.exit(1)}
 if(PASS)save(accounts);else console.error('警告：未设YDPC_PASSPHRASE，凭证不落盘');}
const clients=accounts.map(acc=>new YdpcClient(acc,{
 appendLog:(src,msg)=>console.log(new Date().toISOString(),src,String(msg).replace(/1\d{10}/g,m=>m.slice(0,3)+'****'+m.slice(7))),
 saveConfig:()=>save(accounts)}));
(async()=>{for(const c of clients){await c.login().catch(()=>{});c.startKeepAliveWorker();}
 console.log('保活已启动，账号数',clients.length);
 const port=parseInt(process.env.YDPC_HEALTH_PORT||'18767');
 http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify(clients.map(c=>({name:c.account.name,status:c.metrics.status,result:c.metrics.lastHeartbeatResult,at:c.metrics.lastHeartbeatTime}))));})
  .listen(port,'127.0.0.1',()=>console.log('健康检查 http://127.0.0.1:'+port));})();
process.on('SIGTERM',()=>{clients.forEach(c=>c.stopKeepAliveWorker&&c.stopKeepAliveWorker());process.exit(0)});
