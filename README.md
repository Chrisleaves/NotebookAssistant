<div align="center">

<img alt="NotebookAssistant NA Logo" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/logo-na.png" width="88" height="88" />

# NotebookAssistant

**面向 Windows 的本地优先 AI 笔记本与知识研读工作台**  
离线时，它是融合 Obsidian 一体化实时预览、多格式文档库与关系图谱的本地笔记工作台；联网接入你自己的大模型 API Key 后，即可开启严控来源的 AI 溯源问答与三大 Studio 学习引擎。

[![Version](https://img.shields.io/badge/version-v1.1.1-47728A.svg)](#后续计划)
[![Windows](https://img.shields.io/badge/Platform-Windows-0078D6.svg)](#安装与使用指南)
[![Tauri](https://img.shields.io/badge/Tauri-2.0-24C8D8.svg)](#技术栈概览)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB.svg)](#技术栈概览)

</div>

---

## 核心功能与实机展示

### 1. 笔记本大厅、风景封皮与浅色 / VSCode 炭黑双主题

- **多本独立隔离**：按课程、项目或研究主题分别创建笔记本，每本的资料、笔记、图片附件、对话与 Studio 产物彼此完全隔离，互不串味。
- **风景封皮与标签整理**：内置 5 款国家高清实景封皮（中国桂林山水、美国优胜美地、日本富士山樱、瑞士阿尔卑斯、挪威峡湾），也支持上传本地图片作自定义封皮；提供标签筛选、置顶、归档与顶栏就地直输跨本全局检索（`Ctrl+K`）。
- **现代岛屿式布局与 VSCode 风格炭黑深色模式**：采用 48px 单层一体化无边框顶栏（集成版本更新展开卡片、应用设置、深浅主题一键切换与独立「AI设置」入口）及圆角浮岛视觉层次；深色模式采用纯正中性炭黑（`#161616` / `#1E1E1E`），彻底告别冷蓝偏色，长时间夜间研读柔和护眼。

<p align="center">
  <img alt="浅色模式笔记本大厅" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/home-light.png" width="100%" />
  <sub>浅色模式笔记本大厅：居中欢迎横幅、48px 一体化无边框顶栏与风景封皮笔记本卡片</sub>
</p>

<p align="center">
  <img alt="VSCode 炭黑深色模式大厅" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/home-dark.png" width="100%" />
  <sub>VSCode 风格纯炭黑深色模式：中性炭黑浮岛卡片搭配柔光风景封皮，夜间专注不刺眼</sub>
</p>

---

### 2. 多格式资料阅读、Obsidian 一体化双链笔记与 AI 溯源问答（Ask）

- **拖拽即入库与本机原生高保真 PPT 渲染**：直接从系统拖入 **PDF**、**Word（`.docx`）**、**PPT（`.pptx`）** 与 **Markdown（`.md`）**；采用「并行文本解析 → 本机原生批量渲染」两阶段管线，按 **Microsoft PowerPoint → WPS Office → LibreOffice** 优先级调用本机渲染引擎，排版与中文字体 1:1 还原，免除数百 MB 内置运行库负担。
- **Obsidian 式阅读/编辑合一 Live Preview 笔记**：编辑与阅读无缝合二为一，支持单回车自然换行、中性墨黑标题与光标级语法显隐；配备编辑器专属自定义右键菜单，屏蔽网页原生菜单干扰。
- **图片纯图粘贴、`附件/` 自动归档与内置图片预览器**：在笔记中粘贴图片或文件时，自动在同级目录创建/复用 `附件/` 文件夹保存并紧贴光标呈现**纯图片**（无多余空行）；**双击图片**切换为纯引用语法编辑（此时隐藏图片），点击任意空白处、移开光标或失焦即刻切回纯图预览；左侧 `Notes` 目录下的 `.png / .jpg / .webp` 等图片采用专属 3D 图像图标，点击即可在中栏内置 **独立图片预览器** 中缩放、滚轮缩放、拖拽平移、90° 旋转或定位到系统文件夹；支持笔记右键 **导出为 PDF（图文完整同步至 Notes）** 与 **在文件夹中显示**。
- **笔记目录一键批量删除**：左侧「笔记目录」顶栏内置垃圾桶批量删除模式，点击即可同时勾选来源文档、双链笔记、图片附件或子文件夹一键移入系统回收站（不干扰原有 AI 问答作用域勾选）。
- **VSCode 式任意多分屏与自由拖拽标签页**：支持鼠标拖拽标签页跨窗排序与分屏（兼容 Tauri WebView2 原生交互），任意含多标签窗口均可继续拆分并保持紧凑分屏细缝；仅当某分屏内标签全部关闭时自动收起该分屏，关闭最后一个标签页后呈现清爽的左侧选文引导。
- **严控来源的 AI 溯源问答（Ask）**：在左侧笔记目录勾选参考来源范围，AI 严格依据勾选资料作答并附 `[1]`、`[2]` 页码角标（点击直达原文页码高亮定位）；支持平滑弹簧动效实时切换模型、可折叠思考过程、流式生成时自由上滚回看，以及早 / 午 / 晚分时段暖心问候与首句自动命名会话。

<p align="center">
  <img alt="三栏岛屿式工作台与分屏溯源研读" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/workbench-ask.png" width="100%" />
  <sub>三栏岛屿式工作台：左侧精简笔记目录、中间 VSCode 紧凑分屏（PDF 源码阅读 + Obsidian 式 Live Preview 笔记）、右侧带页码角标的 Ask 溯源问答</sub>
</p>

---

### 3. 三大 Studio 学习引擎（后台静默生成）

聚焦深度学习与考前复习场景，右侧 Studio 面板精简提炼为 **3 大核心学习引擎**；全部支持必填主题、自定义**侧重内容**与带平滑展开动效的**参考来源选择器**，提交后在后台以流光卡片静默生成，不打断阅读与写作，完成后右上角滑入提示弹窗并点亮未读角标：

- **概念知识卡**：自动提炼核心术语与原文解释，中栏单卡居中呈现，配备立体 3D 拿取翻转动画与底部进度条切换，背面直达原文页码出处。
- **AI 问答自测**：支持自定义题量（1–20 题）与自由勾选题型（**单选题 / 多选题 / 填空题**），单题居中左右翻题作答，提交即时自动批改判分并附放大易读的原文溯源解析。
- **层级思维导图**：将长文档知识脉络组织为可交互树状图谱，首次打开居中放大展示根节点，点击展开/收起分支时平滑自适应视野，支持滚轮缩放、空白左键自由拖拽平移与节点原文直达。

> 所有 Studio 产物在右侧列表、中间标签页与画布顶栏统一采用专属双色图标标识，并支持一键转存为个人 Markdown 笔记，持续沉淀到你的知识库中。

<p align="center">
  <img alt="Studio 概念知识卡居中翻卡学习" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/studio-flashcards.png" width="100%" />
  <sub>Studio 概念知识卡：单卡居中呈现与立体 3D 翻转学习，底部进度条与左右箭头快速切卡，背面直达原文出处</sub>
</p>

<p align="center">
  <img alt="Studio AI 问答自测与溯源解析" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/studio-quiz.png" width="100%" />
  <sub>Studio AI 问答自测：中栏单题居中作答、即时批改判分并附放大易读的原文溯源解析与页码跳转</sub>
</p>

<p align="center">
  <img alt="Studio 层级思维导图交互画布" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/studio-mindmap.png" width="100%" />
  <sub>Studio 层级思维导图：根节点居中起手、展开分支自适应视野，支持滚轮缩放、拖拽平移与节点原文溯源</sub>
</p>

---

### 4. 离线双链笔记与仿 Obsidian 引力关系图谱

- **本地标准文件，零格式锁定**：所有原始资料、Markdown 笔记与 `附件/` 图片均以标准文件存于本地目录，支持 `[[双链]]` 互连，可直接用 Obsidian 打开或通过 Git 备份。
- **离线实时引力关系图谱**：无需联网即可将来源文档、双链笔记与 Studio 产物织成带引力与斥力物理平衡的圆形节点网络，支持缩放、拖拽并固定节点位置、悬停高亮邻居，点击未创建双链还能一键建档。

---

### 5. 多厂商 AI 设置、应用内更新与个性化字体 / 多语言

- **开箱适配 13 家主流云端大模型**：涵盖国内主流平台（DeepSeek、通义千问、豆包、智谱 GLM、Kimi、MiniMax、小米 MiMo、腾讯混元、百度千帆、讯飞星火、硅基流动）与国际平台（OpenAI、Google Gemini），同时兼容自定义 OpenAI 接口（支持无密钥本地网关）。
- **向导式配置、任务分槽与密钥安全**：选厂商 → 输 Key 自动拉取可用模型 → 测试连通即可启用；支持按主对话 / 深度推理 / 视觉 / 向量槽位灵活分配并内置 Token 用量统计；全部 API Key 由 Windows 凭据管理器加密保存，工作区零明文。
- **10 款主流字体 × 4 种全站语言 × 三档全局缩放**：内置宋体、思源黑体、思源宋体、微软雅黑、苹方/黑体、楷体、仿宋、霞鹜文楷、Inter、Roboto 等 10 款中英文字体（在线按需加载 Google Fonts，离线无缝回退本机字体）；支持 **简体中文 / 繁體中文 / English / 日本語** 一键切换与 **标准 / 舒适大号 / 特大号** 三档缩放。
- **应用内更新检查、更新后日志提醒与 5 版本本地回退 UI**：启动后自动静默检查 GitHub Release 新版本，顶栏浮现更新进度胶囊并支持在品牌卡片中手动检查、浏览「更新日志」与管理最近 5 个历史版本回退；每次更新后首次启动会在右下角弹出常驻更新摘要卡片，一键了解完整更新内容。
- **首次打开实景图文新手引导**：新用户首次打开自动展示 6 步实景图文卡片引导（涵盖笔记本大厅、资料分屏笔记、AI 大模型配置、勾选溯源问答与 Studio 知识卡/问答解析/思维导图），支持方向动效左右切换、跳过及在「应用设置」中随时再看一次。

<p align="center">
  <img alt="多厂商 AI 设置向导" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/model-settings.png" width="100%" />
  <sub>多厂商 AI 设置向导：清晰分组展示国内外 13 家主流大模型官方图标，支持按需拉取模型与多槽位分配</sub>
</p>

<p align="center">
  <img alt="首次启动实景图文新手引导" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/onboarding-guide.png" width="100%" />
  <sub>实景图文新手引导：以真实局部界面演示搭配简明说明，左右平滑切换、一键跳过，并支持在应用设置中随时再看一次</sub>
</p>

---

## 技术栈概览

| 模块 | 主要技术 |
|---|---|
| 桌面端框架 | Tauri 2.0（Rust + Windows WebView2） |
| 前端界面 | React 19、TypeScript、Vite、Tailwind CSS、Radix UI、Zustand、TanStack Query |
| 编辑与预览组件 | CodeMirror 6（Obsidian 式 Live Preview 双链编辑）、内置图片预览器、PDF.js、本机原生 PPT 渲染桥接（PowerPoint → WPS → LibreOffice） |
| 后端与 AI 服务 | Python 3.11+、FastAPI、OpenAI 兼容网关、SQLite（FTS5 本地全文索引）、Windows 凭据管理器 |
| 文档解析与导出 | PyMuPDF、`python-docx`、`python-pptx`（解析）、HTML/Print 矢量 PDF 笔记导出 |

---

## 安装与使用指南

### 方式一：下载独立 Windows 安装包（推荐，免配置任何环境）

1. 前往本仓库右侧 **[Releases](https://github.com/Chrisleaves/NotebookAssistant/releases)** 页面下载最新版 `NotebookAssistant_x.x.x_x64-setup.exe`；
2. 双击运行中文安装向导，可**自由选择安装目录**，安装完成页支持勾选**「创建桌面快捷方式」**；
3. **全应用目录内闭环**：所有笔记本、文档、双链笔记与更新包均默认保存在安装目录内的 `data/` 与 `update/` 下（运行库整洁收归 `runtime/lib/`），不散落写入 C 盘用户目录；目录内自带独立 **`uninstall.exe`** 卸载程序；
4. **系统托盘与双通道免限流更新**：点击关闭按钮支持选择「缩小到系统托盘」或「完全关闭程序」并记住默认选择；应用内检查更新采用原生 ETag + 免限流网页通道，支持后台静默下载、SHA-256 校验、一键更新重启及最近 5 个历史版本随时回退。

> 提示：高保真 PPT 幻灯片预览将自动按 **Microsoft PowerPoint → WPS Office → LibreOffice** 优先级调用本机已安装的办公软件，无需额外配置；若本机均未安装，预览区会给出安装引导并保留一键重新渲染，且不影响右侧 AI 溯源问答。

### 方式二：从源码本地开发运行

如需二次开发或本地调试，需要具备 **Python 3.11+**、**Node.js 20+** 与 **Rust**。

#### 1. 启动后端服务

```powershell
cd src/backend

# 创建并激活 Python 环境（以 Conda 为例）
conda create -n NAenv python=3.13 -y
conda activate NAenv
python -m pip install -e ".[dev]"

# 启动本地后端服务
$env:NOTEBOOK_DEV_MODE="1"
$env:NOTEBOOK_API_TOKEN="dev-local-token"
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 18765
```

#### 2. 启动前端或桌面窗口

```powershell
cd src/frontend
npm install

# 启动 Windows 原生桌面窗口（推荐）
npm run tauri dev

# 或仅在浏览器中打开（http://127.0.0.1:1420）
npm run dev
```

#### 3. 本机一键构建独立 Windows 安装包

```powershell
# 自动打包独立 Python 后端引擎并构建 NSIS 安装包，成品输出至 release_artifacts/
.\scripts\build_release.ps1
```

---

## 后续计划

- [x] **核心功能、现代岛屿工作台与安全稳定加固（`v0.0.1` ~ `v0.4.0`）**：已完成多本隔离大厅、多格式文档预览、本机原生高保真 PPT 批量渲染、严控来源的 AI 溯源问答、三大聚焦学习 Studio 引擎（概念知识卡 / AI 问答自测 / 层级思维导图）、离线双链与引力关系图谱、13 家主流大模型适配、10 款字体 × 4 种语言切换与应用内更新/回退 UI；并在 **`v0.2.0` ~ `v0.4.0`** 完成仿 Antigravity 现代岛屿式全局布局、VSCode 风格纯炭黑深色模式、Obsidian 式阅读/编辑合一 Live Preview（紧贴光标纯图粘贴无假空行 + 双击纯语法 / 点空白纯图互斥切换 + 中性黑墨标题）、内置独立图片预览器与 3D 图像文件图标、左侧「笔记目录」垃圾桶一键批量删除、WebView2 兼容自由拖拽标签页与任意多窗口紧凑分屏、空画布状态持久化、全局界面零路径文本、更新后右下角常驻摘要卡 + 本次更新日志弹窗、6 步实景图文新手引导及全链路后端安全稳定加固（PDF 导出字体子集化 511 倍瘦身、非笔记写保护、密钥域名防护、工作区回滚、SSE 异常兜底与 Windows 多编码兼容）。
- [x] **独立 Windows 安装包与自动更新正式版（`v1.0.0` ~ `v1.0.1`）**：封装免 Python / 免 Rust 环境的独立 Python 引擎与 Tauri 2.0 NSIS 中文安装程序，支持自定义安装目录、全目录闭环存储（`data/`、`update/`、`runtime/lib/`）、可选桌面快捷方式、独立 `uninstall.exe` 卸载程序、系统托盘常驻与关闭选择记忆弹窗、Windows Job Object 进程托管、免限流双通道应用内更新/SHA-256 校验/静默覆盖重启/5 版本一键回退，以及 GitHub Actions 标签自动构建发布工作流。

---

## 开源致谢

本项目在设计过程中参考了以下优秀开源项目的理念：  
[pydantic-ai](https://github.com/pydantic/pydantic-ai) · [PageIndex](https://github.com/VectifyAI/PageIndex) · [Kotaemon](https://github.com/Cinnamon/kotaemon) · [open-notebook](https://github.com/lfnovo/open-notebook) · [SurfSense](https://github.com/MODSetter/SurfSense) · [rag-critic](https://github.com/samjanjua6/rag-critic)
