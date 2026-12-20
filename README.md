# 移动云电脑保活（独立版）
从cloud保活面板精简：只保活移动云电脑（和家亲/爱家），多账号、自动开机守护、心跳+数据面保活。
纯本地、凭证口令加密落盘、日志手机号打码。带Web面板：账号状态、保活开关、日志、添加/删除账号。

## 面板
- 地址 http://宿主机局域网IP:18767 （如 http://192.168.1.12:18767），局域网可访问，本机也可用 http://127.0.0.1:18767 。
- 访问密码：`YDPC_PANEL_PASSWORD`，不设则用 `YDPC_PASSPHRASE`。登录5次错锁5分钟，写操作有CSRF校验。
- 面板是HTTP明文，只在可信局域网用，强密码，勿在路由器做公网端口转发。只想本机访问：Docker把compose端口改回 `127.0.0.1:18767:18767`，青龙/直跑设 `YDPC_BIND=127.0.0.1`。
- 健康检查 http://宿主机局域网IP:18767/healthz

## Docker版
cd docker && cp .env.example .env  # 填强口令；账号可留空，启动后在面板添加
docker compose up -d --build
# 老版本compose用 docker-compose up -d --build
首次导入/面板添加后凭证加密存卷，.env里YDPC_ACCOUNTS可清空（口令别改）。

## 青龙版
把整个目录放青龙 scripts/ydpc-keepalive/，环境变量加 YDPC_PASSPHRASE（必填，兼面板密码，
或另加 YDPC_PANEL_PASSWORD），YDPC_ACCOUNTS 可留空在面板添加。
手动运行 qinglong/ydpc_keepalive_ql.js（常驻，单例锁防重复）。面板同上，局域网IP:18767访问。

## 说明
- 两种登录：面板「验证码登录」填手机号发短信码、填码即登录保活（无需密码，登录态加密落盘，失效后在面板重新收码补登）；或密码添加（和家亲主账号）。
- 验证码60秒限发一次、10分钟有效、错5次需重发。
- 逆向官方协议，平台改版可能失效；副卡先试。
