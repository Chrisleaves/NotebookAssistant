<div align="center">

<img alt="NotebookAssistant NA Logo" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/logo-na.png" width="88" height="88" />

# NotebookAssistant

**面向 Windows 的本地优先 AI 笔记本与知识研读工作台**  
离线时，它是融合 Obsidian 一体化实时预览、多格式文档库与关系图谱的本地笔记工作台；联网接入你自己的大模型 API Key 后，即可开启严控来源的 AI 溯源问答与三大 Studio 学习引擎。

[![Version](https://img.shields.io/badge/version-v1.1.2-47728A.svg)](https://github.com/Chrisleaves/NotebookAssistant/releases)
[![Windows](https://img.shields.io/badge/Platform-Windows-0078D6.svg)](#安装与使用指南)
[![Tauri](https://img.shields.io/badge/Tauri-2.0-24C8D8.svg)](#技术栈概览)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB.svg)](#技术栈概览)

</div>

---

## 核心功能与实机展示

### 1. 笔记本大厅、国家高清实景封皮与浅色 / VSCode 炭黑双主题

- **多本独立隔离**：按课程、项目或研究主题分别创建笔记本，每本的资料、笔记、图片附件、对话与 Studio 产物彼此完全隔离，互不串味。
- **国家高清实景封皮与标签整理**：内置 5 款世界地标高清实景封皮（**中国桂林山水、美国优胜美地、日本富士山樱、瑞士阿尔卑斯、挪威峡湾**）并自动叠加强化可读性的柔雾遮罩，同时支持上传本地图片作自定义封皮；提供标签筛选、置顶、归档与顶栏就地直输跨本全局检索（`Ctrl+K`）。
- **现代岛屿式布局与 VSCode 风格炭黑深色模式**：采用 48px 单层一体化无边框顶栏（集成版本更新展开卡片、应用设置、深浅主题一键切换、独立「用量」统计与「AI设置」入口）及圆角浮岛视觉层次；深色模式采用纯正中性炭黑（`#161616` / `#1E1E1E`），长时间夜间研读柔和护眼。

<p align="center">
  <img alt="浅色模式笔记本大厅" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/home-light.png" width="100%" />
  <sub>浅色模式笔记本大厅：居中欢迎横幅、48px 一体化无边框顶栏与国家高清实景封皮卡片</sub>
</p>

<p align="center">
  <img alt="VSCode 炭黑深色模式大厅" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/home-dark.png" width="100%" />
  <sub>VSCode 风格纯炭黑深色模式：中性炭黑浮岛卡片搭配柔光实景封皮，夜间专注不刺眼</sub>
</p>

---

### 2. 多格式资料自由浏览、Obsidian 一体化双链笔记、KaTeX 公式与 AI 溯源问答（Ask）

- **拖拽即入库与本机原生高保真 PPT 渲染**：直接从系统拖入 **PDF**、**Word（`.docx`）**、**PPT（`.pptx`）** 与 **Markdown（`.md`）**；采用「并行文本解析 → 本机原生批量渲染」两阶段管线，按 **Microsoft PowerPoint → WPS Office → LibreOffice** 优先级调用本机渲染引擎，排版与中文字体 1:1 还原。
- **PDF / PPT「自由操作模式」**：预览栏内置一键切换的 **「自由操作模式」**——开启后解除适宽限制，支持鼠标滚轮以光标为中心自由缩放（40%–300%）与左键拖拽平移查看图表与公式细节；再次点击即刻切回自适应上下滚动翻页。
- **全站 KaTeX 数学公式书面化渲染**：完整支持行内公式（`$...$` / `\(...\)`）与块级公式（`$$...$$` / `\[...\]`），在 Ask 溯源问答、Studio 知识卡 / 问答自测 / 思维导图以及双链笔记 Live Preview 中均可呈现印刷级数学排版。
- **Obsidian 式阅读/编辑合一 Live Preview 笔记与内置图片预览器**：支持单回车自然换行、中性墨黑标题、光标级语法显隐与编辑器专属右键菜单；粘贴图片自动归档至同级 `附件/` 目录并纯图渲染（双击切纯语法，点击空白处即刻恢复纯图）；左侧图片文件采用专属图标，支持内置独立图片预览器缩放、拖拽与旋转，并支持笔记一键 **导出为 PDF**、**在文件夹中显示** 及左侧「笔记目录」垃圾桶 **一键批量删除**。
- **VSCode 式任意多分屏与自由拖拽标签页**：支持鼠标拖拽标签页跨窗排序与紧凑分屏；仅当某分屏内标签全部关闭时自动收起该分屏，关闭全部标签页后记忆清爽的选文空画布状态。
- **严控来源的 AI 溯源问答（Ask）**：在左侧勾选参考来源范围，AI 严格依据勾选资料作答并附 `[1]`、`[2]` 页码角标（点击直达原文高亮定位）；提问框底栏集成弹簧动效模型切换与本本专属「用量」入口，支持折叠思考过程、流式生成时随时上滚回看及早 / 午 / 晚分时段暖心问候。

<p align="center">
  <img alt="三栏岛屿式工作台与分屏溯源研读" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/workbench-ask.png" width="100%" />
  <sub>三栏岛屿式工作台：左侧精简笔记目录、中间支持「自由操作模式」的 PDF 预览、右侧带页码角标与底栏专属「用量」入口的 Ask 溯源问答</sub>
</p>

---

### 3. 三大 Studio 学习引擎（后台静默生成）

聚焦深度学习与考前复习场景，右侧 Studio 面板提炼为 **3 大核心学习引擎**；全部支持必填主题、自定义**侧重内容**与带平滑展开动效的**参考来源选择器**，提交后在后台以流光卡片静默生成，完成后右上角滑入提示弹窗并点亮未读角标：

- **概念知识卡**：自动提炼核心术语与原文解释（完整支持 KaTeX 数学公式），中栏单卡居中呈现，配备立体 3D 拿取翻转动画与底部进度条切换，背面直达原文页码出处。
- **AI 问答自测**：支持自定义题量（1–20 题）与自由勾选题型（**单选题 / 多选题 / 填空题**），单题居中左右翻题作答，提交即时自动批改判分并附放大易读的原文溯源解析。
- **层级思维导图**：由 AI 依据勾选来源**自主规划合理分支结构**，首次打开居中放大展示根节点，点击展开/收起时平滑自适应视野；**完整持久化展开状态、缩放比例与拖拽坐标**（点击引用跳转回看原文再切回不再收起），并强化主节点正文层级、弱化下方引用角标。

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
  <sub>Studio 层级思维导图：AI 自主规划分支、主次分明的节点排版与跨标签状态持久保持</sub>
</p>

---

### 4. 离线双链笔记与仿 Obsidian 引力关系图谱

- **本地标准文件，零格式锁定**：所有原始资料、Markdown 笔记与 `附件/` 图片均以标准文件存于应用目录内，支持 `[[双链]]` 互连，可直接用 Obsidian 打开或通过 Git 备份。
- **离线实时引力关系图谱**：无需联网即可将来源文档、双链笔记与 Studio 产物织成带引力与斥力物理平衡的圆形节点网络，支持缩放、拖拽并固定节点位置、悬停高亮邻居，点击未创建双链还能一键建档。

---

### 5. 独立 Token 用量统计、精简 3 槽位 AI 设置与个性化体验

- **独立「Token 用量统计」与笔记本明细视图**：
  - 纯净展示 **输入 Tokens / 输出 Tokens / 总计 Tokens** 与 **API 调用次数**（彻底去除失真的美元费用估算）；
  - **大厅视图**提供 **`总览 | 笔记本用量明细`** 双页签：支持近 7 / 30 / 90 天切换、笔记本下拉筛选、按 **「调用类型（Chat / Studio）」** 或 **「按笔记本」** 堆叠柱形图对比、柱体平滑向上生长动效、**鼠标旁随动悬浮明细卡片**与 30/90 天原生可拖动横向滚动条；
  - **工作台视图**将入口置于右侧 Ask 提问框底栏，打开后专注展示当前这一本笔记本的专属 Token 消耗。
- **开箱适配 13 家主流大模型 & 精简 3 任务槽位**：涵盖国内外 13 家主流云端平台及自定义 OpenAI 接口；拉取可用模型后**默认全不勾选**并提供一键全选开关，完全由用户自主挑选；任务槽位精简为 **主对话 / 深度推理 / 多模态视觉** 3 项（未单独指定时自动跟随主对话槽位）；全部 API Key 由 Windows 凭据管理器加密托管，磁盘零明文。
- **10 款主流字体 × 4 种全站语言 × 三档全局缩放**：内置宋体、思源黑体、思源宋体、微软雅黑、苹方/黑体、楷体、仿宋、霞鹜文楷、Inter、Roboto 等 10 款中英文字体；支持 **简体中文 / 繁體中文 / English / 日本語** 与 **标准 / 舒适大号 / 特大号** 一键切换。
- **应用内免限流更新、更新日志提醒与图文新手引导**：启动自动静默检查 GitHub Release 新版本，支持后台静默下载、SHA-256 校验、一键覆盖重启与最近 5 个历史版本回退；每次更新后首次启动于右下角弹出更新摘要卡；首次打开提供 6 步实景图文新手引导（可随时在应用设置中重看）。

<p align="center">
  <img alt="独立 Token 用量统计与笔记本明细视图" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/usage-analytics.png" width="100%" />
  <sub>独立 Token 用量统计：支持「总览 / 笔记本用量明细」双视图、按笔记本堆叠柱形图、底部横向拖动浏览与鼠标旁随动悬浮详情卡片</sub>
</p>

<p align="center">
  <img alt="精简三槽位 AI 设置" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/model-settings.png" width="100%" />
  <sub>精简 AI 设置与 3 任务槽位：主对话、深度推理与多模态视觉三槽解耦，未单独设置时自动跟随主对话槽位</sub>
</p>

<p align="center">
  <img alt="首次启动实景图文新手引导" src="https://raw.githubusercontent.com/Chrisleaves/NotebookAssistant/assets/screenshots/onboarding-guide.png" width="100%" />
  <sub>实景图文新手引导：以真实局部界面演示搭配简明说明，左右平滑切换、一键跳过，并支持在应用设置中随时再看一次</sub>
</p>

---

## 技术栈概览

| 模块 | 主要技术 |
|---|---|
| 桌面端框架 | Tauri 2.0（Rust + Windows WebView2 + 原生系统托盘） |
| 前端界面 | React 19、TypeScript、Vite、Tailwind CSS、Radix UI、Zustand、TanStack Query、KaTeX |
| 编辑与预览组件 | CodeMirror 6（Obsidian 式 Live Preview 双链与公式编辑）、内置图片预览器、PDF.js（自由操作缩放/拖拽）、本机原生 PPT 渲染桥接（PowerPoint → WPS → LibreOffice） |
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

## 开源致谢

本项目在设计过程中参考了以下优秀开源项目的理念：  
[pydantic-ai](https://github.com/pydantic/pydantic-ai) · [PageIndex](https://github.com/VectifyAI/PageIndex) · [Kotaemon](https://github.com/Cinnamon/kotaemon) · [open-notebook](https://github.com/lfnovo/open-notebook) · [SurfSense](https://github.com/MODSetter/SurfSense) · [rag-critic](https://github.com/samjanjua6/rag-critic)
