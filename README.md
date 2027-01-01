# 阿瓦隆酒馆 · Avalon Tavern

**5–10 人围坐一桌，手机和电脑打开浏览器就能玩。** 一个人在电脑上开服，朋友用链接和入场暗号加入。选好造型，藏好身份，看看谁会在任务出发前突然跳上桌。

![五位玩家在 3D 酒馆里围桌组队，队长正在挑选第一轮任务的第二名队员](docs/screenshots/table.jpg)

[快速启动](#快速启动) · [邀请朋友](#邀请朋友) · [房规](#房规) · [操作](#操作) · [部署](#部署) · [开发与测试](#开发与测试)

## 快速启动

开服电脑建议安装 [Node.js 24](https://nodejs.org/)。下载仓库 ZIP 并解压，或使用 Git 克隆。

```sh
git clone https://github.com/Maxduan1101/avalon-tavern.git
cd avalon-tavern
```

在含有 `package.json` 的目录执行以下命令。已下载 ZIP 的玩家从这里开始。

```sh
npm ci
npm run setup
npm run dev
```

1. 打开 [本机游戏页](http://127.0.0.1:3000)，选择造型并填写昵称。
2. 用文本编辑器打开项目根目录的 `.env`，复制 `GAME_ACCESS_CODE=` 后面的值作为入场暗号。macOS 访达里按 `⌘ ⇧ .` 可显示隐藏文件。
3. 第一位入座的玩家成为房主。一个人可以先试造型和跑酷，正式开局需要 5–10 名玩家。

`npm run setup` 只补齐缺失的配置文件，重复执行会保留已有口令。停止服务按 `Ctrl+C`。

## 邀请朋友

默认仅开服电脑可以访问。想让手机或其他电脑一起玩，请让大家连到同一个可信的 Wi-Fi。

1. 停止服务，在 `.env` 中把 `HOST=127.0.0.1` 改成 `HOST=0.0.0.0`，保存并重启。
2. 从终端的 `LAN` 地址或游戏内「玩家 → 邀请好友」复制局域网链接。把链接和入场暗号私下发给朋友，管理口令仅自己保留。
3. 房主选择人数，在「配置」里确定规则。其他人点「准备」，全员到齐后由房主开局。

同一台电脑模拟多位玩家时，请用不同的浏览器或独立用户配置。普通标签页会共享登录信息。本版一次只开一桌，不含 AI 补位和内置语音，大家可以另开群通话。

## 房规

从「经典」「原项目变体」或「自定义」开始。房主可按人数保存角色组合、五轮任务人数、失败牌门槛、队长票、平票判定、提案上限和提醒时间。修改配置后玩家需要重新准备。

| 局面 | 本桌如何处理 |
| --- | --- |
| 队长想换人 | 表决结束前可撤销车队，选票清空，队长和任务不变。强制出队可在首张任务牌提交前撤回。 |
| 连续否决 | 经典规则下连续 5 次否决，坏人获胜。变体在末次提案时强制出队。 |
| 提前刺杀 | 胜负未定时，刺客可点「立即刺杀」。命中梅林则坏人胜，选错则好人胜。确认后立即结算。 |
| 三次任务成功 | 坏人亮明身份，刺客选择目标。命中梅林可以翻盘。 |
| 三次任务失败，或否决达到获胜上限 | 坏人已胜，刺客再猜一次梅林。结算公开目标和命中结果，胜负保持不变。 |
| 自定义牌局没有刺客和梅林 | 达到胜利条件后直接结算。 |

大厅离线满 5 分钟会腾出座位。对局中系统保留座位和已提交的选择，提醒时间结束不会替玩家出牌。断线后请用原设备和原浏览器重新打开页面。

## 操作

<img src="docs/screenshots/mobile.jpg" alt="手机竖屏组队，底部有自由摇杆、冲刺、跳跃和回座按钮" width="224" align="right">

| 动作 | 电脑 | 手机 |
| --- | --- | --- |
| 走动 | WASD、方向键或点击目的地 | 拖动摇杆或轻点目的地 |
| 冲刺 / 跳跃 | Shift / 空格 | 右手点冲刺或跳跃 |
| 回座 | R | 点「回座」 |
| 看全桌 | 拖动转向，滚轮缩放 | 拖动转向，双指缩放 |
| 选队员或刺杀目标 | 点击人物或名牌 | 轻点人物或名牌 |

**等人时可以玩跳台。** 在 3D 圆桌上离座，跟着箭头依次跳上 1、2、3 号木桶。也可以直接点跳台助跑起跳。冲刺冷却 1.2 秒，空中也能冲刺。回座会重置个人进度，牌局不受影响。

大厅可换 16 种造型，包括带冰翼和蓝色蝴蝶结的琪露诺 Fumo。外观与隐藏身份各自独立。掷骰和放屁全桌可见。右上角喇叭可开启动作音效。浏览器支持 WebGL 2 时显示 3D 场景，图形能力受限时自动切换到平面视图，仍可正常对局。

<br clear="right">

## 部署

朋友联机推荐使用构建版。完成上面的依赖安装和初始化后，停止开发服务，再运行以下命令。

```sh
npm run build
npm start
```

- **运行方式**　一个常驻 Node.js 进程同时提供网页和 Socket.IO 连接。SQLite 数据保存在 `data/`，更新程序时请保留该目录和口令文件。只托管静态网页无法进行多人对局。
- **慢网络**　构建版会生成 Brotli 和 gzip 资源。造型、镜头、跑酷和音效由浏览器计算，房间只同步动作和局面变化。身份、选票和胜负由服务端判定。
- **管理**　默认在开服电脑打开 [管理页](http://127.0.0.1:3001/admin)，口令见 `.env.admin`。管理页可以查看人数和开关桌。不要公开管理端口、配置文件或存档。
- **公网**　默认配置面向本机和可信局域网。公网部署需额外配置 HTTPS、WebSocket 反向代理、可信代理地址、回源校验与独立管理通道。详见 [服务配置](src/server/config.ts)、[启动检查](src/server/index.ts) 和 [管理端校验](src/server/privateOps.ts)。请勿直接将开发服务器或默认局域网配置暴露到互联网。

### 常见问题

| 现象 | 处理办法 |
| --- | --- |
| 手机连不上 | 核对手机使用的是电脑的局域网地址。检查系统防火墙是否允许局域网访问 3000 端口。校园网开启设备隔离时，可改用同一个手机热点。 |
| 启动时报端口占用 | 先关闭旧服务。也可以在 `.env` 中修改 `PORT`。若改 `ADMIN_PORT`，同步修改 `ADMIN_ORIGIN` 中的端口。 |
| 刷新后看不到原座位 | 用之前的浏览器配置和相同网址重连。不要在对局中清理站点数据。 |
| 只有平面画面 | 尝试启用浏览器硬件加速或更换支持 WebGL 2 的浏览器。跳台挑战仅在 3D 场景中显示。 |

## 开发与测试

前端使用 TypeScript、Vite 和 Three.js。服务端使用 Node.js、Express、Socket.IO 和 SQLite。项目最低 Node.js 版本为 22.13，推荐使用 24。

| 入口 | 用途 |
| --- | --- |
| [shared](src/shared) | 游戏类型、房规、动作和移动路线 |
| [roomManager.ts](src/server/roomManager.ts) · [domain](src/server/domain) | 组队、投票、任务、刺杀与结算 |
| [roomViews.ts](src/server/roomViews.ts) · [infrastructure](src/server/infrastructure) | 公开和私有视野、房间快照与恢复 |
| [three](src/client/three) · [views](src/client/views) | 角色、酒馆、镜头、跳台与界面 |
| [tavernMotion.ts](src/client/tavernMotion.ts) · [tavernSound.ts](src/client/tavernSound.ts) | 操作、动作同步和本地音效 |

```sh
npm run typecheck
npx eslint src scripts
npm test
npm run build
npm run test:table
npm run test:lobby
```

后两项使用临时数据库。仅验证五人局可运行 `npm run test:table -- 5`。安装 Chrome 或 Playwright Chromium 后，还可以运行以下脚本。

- `node scripts/verify/tavern.mjs` 用五个浏览器会话检查触屏、动作、跳台和车队撤销。
- `node scripts/verify/traffic.mjs` 测量首次入座、刷新、静置和走动产生的通信量。
- `node scripts/build/tavern-portraits.mjs` 从 3D 模型重新渲染头像图集，会更新 `heads16.webp`。琪露诺 Fumo 的独立头像位于 `public/assets/tavern/ice-fumo.png`。

欢迎提交 Issue 和 Pull Request。报告联机问题时请附浏览器、设备、人数、当前阶段和复现步骤，隐去口令、身份信息与真实玩家数据。

## 来源与许可

本项目基于 [Cailishy/avalon](https://github.com/cailishy/avalon) 的单桌改版，保留原作者版权声明。项目代码采用 [MIT 许可](LICENSE)。第三方依赖、角色形象、插画和媒体素材的适用范围见[第三方声明](THIRD_PARTY_NOTICES.md)和[素材说明](public/assets/LICENSE.md)。本项目为非官方作品。
