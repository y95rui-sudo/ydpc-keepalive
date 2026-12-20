# 移动云电脑保活（独立版）
从cloud保活面板精简：只保活移动云电脑（和家亲/爱家），多账号、自动开机守护、心跳+数据面保活。
纯本地、凭证口令加密落盘、健康口只绑127.0.0.1、日志手机号打码。

## Docker版
cd docker && cp .env.example .env  # 填账号密码和强口令
docker compose up -d --build
首次登录成功后可把.env里YDPC_ACCOUNTS清空（凭证已加密存卷，口令别改）。

## 青龙版
把整个目录放青龙 scripts/ydpc-keepalive/，环境变量加 YDPC_ACCOUNTS、YDPC_PASSPHRASE，
手动运行 qinglong/ydpc_keepalive_ql.js（常驻，单例锁防重复）。

## 说明
- 密码登录（和家亲主账号）；短信登录账号请先在爱家App设密码。
- 健康检查 http://127.0.0.1:18767
- 逆向官方协议，平台改版可能失效；副卡先试。
