# 第三方声明与授权范围

## 阿瓦隆酒馆

本项目基于 [Cailishy/avalon](https://github.com/cailishy/avalon) 的单桌版本开发，沿用其 [MIT 代码许可](LICENSE)，保留上游版权声明。下方的授权记录描述上游素材，本仓库仅分发其中一部分。上游音频和原始角色参考图片未收录。

| 本版内容 | 来源与范围 |
| --- | --- |
| `public/assets/tavern/heads9.webp`、`public/assets/tavern/looks9.webp` | 由本版的 Three.js 模型渲染。模型实现见 [src/client/three](src/client/three)，图集生成脚本见 [tavern-portraits.mjs](scripts/build/tavern-portraits.mjs)。 |
| [浅绯模型](src/client/three/blush.ts)和[骨骼](src/client/three/blushRig.ts) | 改编自用户提供的 `Avalon-Rose-Rigged.zip`，Copyright (c) 2026 Avalon contributors，沿用 [MIT 许可](LICENSE)。 |
| `public/assets/animals/` | 贡献者提供的《骗子酒馆》动物与左轮素材，经处理用于浏览器渲染。[QuteJerry 的原始提交](https://github.com/Maxduan1101/avalon-tavern/blob/0deeb28e684480824c4f8713f642a4400031de1b/docs/media/assets.json#L444-L452)声明[清单](docs/media/assets.json)中 `tavern-animals-v6` 的 31 个文件可随本项目公开分发。仓库未附独立的原权利人授权文件。这些文件不适用代码的 MIT 许可，其他用途请另行确认授权。 |
| `ice-fumo.png` | CirnoNine9 在 [#1](https://github.com/Maxduan1101/avalon-tavern/pull/1) 中提交的独立头像。第三方角色权利范围见下文。 |
| `public/assets/tavern/` 中的场景、桌面和座椅，`docs/screenshots/` 中的桌面浏览器和手机模拟截图 | 本改版的美术资源与演示截图，未随根目录代码许可单独授权。 |
| `docs/media/rose.png` | 根据用户提供的半身参考图生成的蔷薇全身设定图。游戏中的蔷薇由 Three.js 建模并渲染。 |
| 角色外观 | 部分游戏造型参考用户提供的插图、手绘和照片，包括与《龙珠》和东方 Project有关的形象。代码许可仅涵盖可授权的实现，不授予第三方角色设计、名称或商标权。复用、改编或分发前请自行确认权限，必要时替换相关形象并重新生成图集。 |
| 动作音效 | 由 [tavernSound.ts](src/client/tavernSound.ts) 在浏览器合成。 |
| `public/assets/host/*.m4a` | 本版 20 条酒保中文配音由 OpenAI Sound 使用同一个虚构男声合成。仓库只包含成品音频，未授予单独的 MIT 素材许可。 |

## 上游许可范围

根目录 [LICENSE](LICENSE) 适用于本项目自行编写的代码、测试、配置和文档。它不会重新授权第三方依赖、第三方素材或 `public/assets` 中的媒体文件；后者以 [素材授权说明](public/assets/LICENSE.md)、[来源表](public/assets/ATTRIBUTION.md) 及上游许可为准。

## 运行依赖

下表列出直接运行依赖的上游声明，不代替随发行物保留完整许可证、版权和 NOTICE。实际版本以 `package-lock.json` 为准，传递依赖也需一并核对：

| 依赖 | 上游许可证 | 上游项目 |
| --- | --- | --- |
| @fontsource/noto-serif-sc（Noto Serif SC 字体，随前端打包） | OFL-1.1 | https://github.com/fontsource/font-files |
| express | MIT | https://github.com/expressjs/express |
| helmet | MIT | https://github.com/helmetjs/helmet |
| livekit-client | Apache-2.0 | https://github.com/livekit/client-sdk-js |
| livekit-server-sdk | Apache-2.0 | https://github.com/livekit/node-sdks |
| three | MIT | https://github.com/mrdoob/three.js |
| lucide | ISC；部分源自 Feather 的图标另含 MIT 声明 | https://github.com/lucide-icons/lucide |
| morphdom | MIT | https://github.com/patrick-steele-idem/morphdom |
| proxy-addr | MIT | https://github.com/jshttp/proxy-addr |
| socket.io / socket.io-client | MIT | https://github.com/socketio/socket.io |
| zod | MIT | https://github.com/colinhacks/zod |

安装后的各包 `LICENSE*`、`NOTICE*` 和 `package.json` 是核对入口。前端构建自动生成 `dist/assets/third-party-licenses.txt`，包含构建器收集到的已打包依赖许可，并在 JS 中注明其访问路径；必须随前端产物一起分发。后端依赖未打包，运行容器保留安装包内许可证，另附项目 LICENSE 和本声明。自动收集不替代核对缺失/特殊 NOTICE，也不涵盖媒体许可。Node.js、Caddy、LiveKit 服务端及基础镜像另遵循各自分发条款。

## 非官方素材

2026-12-12 新增的八张场景、桌面和纹章图片及三首原创循环配乐已获得维护者的单独 MIT 素材许可确认，详见[来源与范围](docs/media/provenance.md)。

项目不包含官方阿瓦隆牌面授权声明，也不代表与原游戏权利人存在合作或认可。角色题材、名称、第三方来源和商标使用应独立审查；没有使用官方图片不等于已经完成所有权利审查。

来源表中的 CC0 是上游声明，不由本项目改成 MIT。2026-10-25 已核对 CC0 文件及派生头像，维护者另同意四张生成图、站点图标和两份自制音效采用 MIT 素材许可；2026-10-29 维护者明确确认现有 16 条 MiniMax 旁白可随本项目公开分发，范围见[录音说明](public/assets/narration/NOTICE.md)，不改为 MIT 或 CC0。确切范围与证据见 [素材审核](docs/media/provenance.md)和 [授权台账](docs/media/assets.json)；技术生成或完整解码通过不是独立的第三方授权证明。
