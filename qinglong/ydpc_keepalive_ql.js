/**
 * cron: 0 0 1 1 *
 * name: 移动云电脑保活
 * 青龙环境变量: YDPC_ACCOUNTS=手机号:密码:备注  YDPC_PASSPHRASE=强口令
 * 常驻运行，青龙里手动运行一次即可，勿设定时重复拉起（脚本自带单例锁）
 */
const fs=require('fs'),path=require('path');
const lock='/tmp/ydpc-keepalive.lock';
try{const pid=parseInt(fs.readFileSync(lock,'utf8'));process.kill(pid,0);console.log('已在运行 pid',pid);process.exit(0)}catch(e){}
fs.writeFileSync(lock,String(process.pid));
process.env.YDPC_DATA_DIR=process.env.YDPC_DATA_DIR||'/ql/data/ydpc-keepalive';
require(path.join(__dirname,'..','src','keepalive.js'));
