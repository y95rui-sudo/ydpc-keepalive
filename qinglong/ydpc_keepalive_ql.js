/**
 * cron: 0 0 1 1 *
 * name: 移动云电脑保活
 * 青龙环境变量: YDPC_PASSPHRASE=强口令(必填,兼面板密码) YDPC_ACCOUNTS=手机号:密码:备注(可留空,面板添加) YDPC_PANEL_PASSWORD=面板密码(可选)
 * 面板 http://局域网IP:18767 访问（访问密码保护，勿公网转发；只想本机设 YDPC_BIND=127.0.0.1）
 * 企业微信对话指令：面板填回调Token/EncodingAESKey/允许指令用户，回调地址 https://域名/wecom/callback（反代HTTPS到18767）
 * 常驻运行，青龙里手动运行一次即可，勿设定时重复拉起（脚本自带单例锁）
 */
const fs=require('fs'),path=require('path');
const lock='/tmp/ydpc-keepalive.lock';
try{const pid=parseInt(fs.readFileSync(lock,'utf8'));process.kill(pid,0);console.log('已在运行 pid',pid);process.exit(0)}catch(e){}
fs.writeFileSync(lock,String(process.pid));
process.env.YDPC_DATA_DIR=process.env.YDPC_DATA_DIR||'/ql/data/ydpc-keepalive';
require(path.join(__dirname,'..','src','keepalive.js'));
