# InfoIsland 信息岛

**以 AI 大模型为核心的 3D 校园信息地图。** 中央最大的火山岛实时聚合全网 AI 大模型资讯，14 座小岛围绕它，装下竞赛、奖助、考证、就业、二手等校园信息；海鸟和游鱼在岛间巡游，每只身上挂着一条消息，点一下镜头就飞过去。

原生 HTML/CSS/JS + Three.js 前端，零依赖 Node.js 服务端，不需要打包工具，`node server.js` 即可运行。

![群岛总览](docs/screenshots/overview.png)

## 亮点

| 功能 | 说明 |
| --- | --- |
| AI 大模型主岛 | 聚合 17 个 RSS 资讯源（量子位、IT之家、cnbeta、TechCrunch、The Verge 等），15 分钟缓存刷新，单源故障自动降级 |
| 鸟鱼随机带消息 | 5 只海鸟 + 4 条游鱼各携带一条资讯标题，优先热点与 AI 方向，每次刷新换稿；点击即镜头定位并打开对应列表 |
| 资讯阅读 | 全部 / 重点 / 最新切换、岛内搜索、摘要展开、跳转原文、收藏、英文一键翻译 |
| 大模型课堂 | 小船入口，4 门课 12 讲讲义 + 小测，学完得积分，进度存 localStorage |
| 专业点评 | 6 个专业鱼群入口，五星评分 + 标签 + 短评，可提交；接口不可用时回退本机并展示标注「示例」的演示数据 |
| 开船探索 | W/A/S/D 或触屏方向键驾驶小船，靠近岛屿自动浮现信息卡 |
| 多端与兜底 | 手机端完整适配；WebGL 不可用时降级为可阅读的信息列表 |

<table>
  <tr>
    <td><img src="docs/screenshots/ai-island.png" alt="AI 大模型岛" /></td>
    <td><img src="docs/screenshots/wildlife.png" alt="鸟鱼资讯深链" /></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/boat.png" alt="开船探索" /></td>
    <td><img src="docs/screenshots/mobile.png" alt="手机端" /></td>
  </tr>
</table>

## 快速开始

需要 Node.js **20 或以上**（仅用标准库，无需 `npm install`）。

```bash
node server.js
# 打开 http://localhost:8000
```

可选环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8000` | 监听端口 |
| `PUBLIC_DIR` | 当前目录 | 静态资源根目录 |
| `TMPDIR` | 系统临时目录 | 资讯快照与点评数据的落盘位置 |

## 目录结构

```
index.html          # 页面骨架、importmap、加载遮罩
css/style.css       # 全部样式（含移动端与兜底列表）
js/app.js           # UI 逻辑：面板、收藏、课堂、点评、筛选
js/data.js          # 15 个岛屿的数据定义、课程讲义与题目、示例数据
js/scene.js         # Three.js 场景：地形、海面、模型、鸟鱼巡游、标签
js/lib/             # 内置 three.module.js 与 addons（GLTFLoader / Sky / Water）
assets/models/      # 53 个 GLB 模型（CC0，见 CREDITS.md）
assets/textures/    # Poly Haven CC0 贴图
server.js           # 零依赖 HTTP 服务：静态文件 + RSS 聚合 + 点评 + 翻译
```

## HTTP 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/news` | 聚合后的资讯列表与同步状态（15 分钟缓存，失败回退快照） |
| GET | `/api/reviews` | 各专业点评列表 |
| POST | `/api/reviews` | 提交一条点评（JSON，限流 + 字段校验） |
| GET | `/api/translate?text=` | 英文转中文，带内存缓存 |
| GET | `/api/health` | 健康检查 |

## 自定义资讯源

打开 `server.js`，修改顶部的 `SOURCES` 数组即可增删来源，字段为 `url`（RSS/Atom 地址）、`source`（显示名）、`module`（归属岛屿 id）、可选的 `scope` 与 `gate`（关键词过滤，避免把无关的社会新闻灌进校园岛）。

## 隐私说明

- 收藏、课堂进度只存在浏览器 `localStorage`，不上传。
- 英文翻译请求会经由服务端转发到公共接口 `api.mymemory.translated.net`，待翻译文本会发送给该第三方；对隐私敏感的场景请自行替换或关闭该功能。
- 点评提交后保存在服务端本地文件，不做用户追踪。

## 已知限制

- 资讯依赖第三方 RSS 源，源站改版或限流时会显示内置示例内容。
- 3D 场景为低多边形风格；触屏设备会自动降低渲染精度（像素比、阴影尺寸、地形细分与植被数量）以保帧率。
- 点评与翻译均为单实例本地存储，未做多用户账号体系。

## 许可证

代码以 [MIT](LICENSE) 许可证开源。第三方模型、贴图与依赖的授权见 [CREDITS.md](CREDITS.md)。
