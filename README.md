<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./src/frontend/public/logo-na-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./src/frontend/public/logo-na-light.svg" />
  <img alt="NotebookAssistant NA Logo" src="./src/frontend/public/logo-na-light.svg" width="88" height="88" />
</picture>

# NotebookAssistant

**面向 Windows 的本地优先 AI 笔记本与知识研读工作台**  
离线时，它是清爽的双链笔记与多格式文档库；联网接入你自己的大模型 API Key 后，即可开启严控来源的 AI 溯源问答与五大 Studio 知识创作工具。

[![Version](https://img.shields.io/badge/version-v0.2.0-47728A.svg)](#后续计划)
[![Windows](https://img.shields.io/badge/Platform-Windows-0078D6.svg)](#本地运行指南)
[![Tauri](https://img.shields.io/badge/Tauri-2.0-24C8D8.svg)](#技术栈概览)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB.svg)](#技术栈概览)

</div>

---

## 核心功能与实机展示

### 1. 笔记本大厅、风景封皮与双主题切换

- **多本独立隔离**：按课程、项目或研究主题分别创建笔记本，每本的资料、笔记、对话与 Studio 产物彼此完全隔离，互不串味。
- **风景封皮与标签整理**：内置 5 款淡雅水彩风景封面，也支持上传本地图片作自定义封皮；提供标签筛选、置顶、归档与顶栏就地直输跨本全局检索（`Ctrl+K`）。
- **一体化无边框顶栏与桌面级体验**：采用 48px 单层顶栏，左侧集成品牌版本展开卡片、应用设置与浅/深护眼主题一键切换，右侧独立提供带文字标签的「AI设置」入口；屏蔽空白区域浏览器原生右键，沉浸专注。

<p align="center">
  <img alt="浅色模式笔记本大厅" src="./docs/screenshots/home-light.png" width="100%" />
  <sub>浅色模式笔记本大厅：居中欢迎横幅、48px 单层一体化顶栏与风景封皮笔记本卡片</sub>
</p>

<p align="center">
  <img alt="深色护眼模式大厅" src="./docs/screenshots/home-dark.png" width="100%" />
  <sub>深色护眼模式：深海夜蓝主题搭配浅雾柔光封皮，长时间夜间阅读不刺眼</sub>
</p>

---

### 2. 多格式资料阅读与严控来源的 AI 溯源问答（Ask）

- **拖拽即入库与本机原生高保真 PPT 渲染**：直接从系统拖入 **PDF**、**Word（`.docx`）**、**PPT（`.pptx`）** 与 **Markdown（`.md`）**；采用「并行文本解析 → 本机原生批量渲染」两阶段管线，按 **Microsoft PowerPoint → WPS Office → LibreOffice** 优先级调用本机渲染引擎（批量导入复用单实例显著提速，排版与中文字体 1:1 还原），本机未安装时清晰引导安装，且免除 320+ MB 内置运行库体积负担。
- **指哪答哪，拒绝胡编**：在左侧目录树自由勾选本次参考的资料范围，AI 严格基于所选内容作答；无依据时主动说明，显著降低幻觉。
- **点击角标直达原文页码**：关键结论附带 `[1]`、`[2]` 等来源标注，点击即可在中间画布精准跳转至对应文档页码并高亮定位。
- **流畅对话体验**：输入框内配备平滑弹簧动效的实时模型切换器与可折叠思考过程；流式输出期间可自由上滚回看前文而不被强制拉底；内置早 / 午 / 晚分时段暖心问候语（每语种 24 句），每次进入默认新开对话，AI 根据首句自动命名，历史会话随时回看。

<p align="center">
  <img alt="三栏溯源研读工作台" src="./docs/screenshots/workbench-ask.png" width="100%" />
  <sub>三栏溯源研读工作台：左侧精简目录树与来源勾选、中间自适应文档阅读、右侧带思考过程与页码角标的 AI 问答</sub>
</p>

---

### 3. 五大 Studio 知识创作工具（后台静默生成）

在右侧 Studio 面板中，5 项创作工具均支持填写**侧重内容**并自由挑选**参考来源**；点击后在后台静默流光生成，不打断你当前的阅读或笔记写作，完成后右上角弹窗并点亮未读提醒：

- **深度研读报告**：先整理可编辑大纲，再撰写结构完整、附带原文出处的长文报告，支持导出 Word（`.docx`）与 PDF。
- **演示文稿 PPT**：逐页生成 16:9 图文幻灯片，支持多套配色、在线微调文字、单页 AI 重写，并可导入学校或企业自定义 `.pptx` 母版导出原生可编辑 PPT 文件。
- **概念知识卡**：自动提炼核心术语与原文解释，中栏单卡居中呈现，点击体验丝滑 3D 翻转记忆并直达原文页码。
- **AI 问答自测**：支持自定义题量（1–20 题）与题型（**单选题 / 多选题 / 填空题**），单题居中左右翻题作答，提交即时自动批改判分并附放大易读的原文溯源解析。
- **层级思维导图**：梳理长文档知识脉络，首次打开自动居中放大展示根节点，点击展开/收起分支时平滑自适应全图视野，支持滚轮缩放、空白左键自由拖拽与节点原文直达。

> 所有 Studio 产物在右侧列表、中间标签页与画布顶栏统一采用专属双色图标标识，并支持一键转存为个人 Markdown 笔记，持续沉淀到你的知识库中。

<p align="center">
  <img alt="Studio 演示文稿 PPT 实时编辑画布" src="./docs/screenshots/studio-ppt.png" width="100%" />
  <sub>Studio 演示文稿 PPT：支持多套主题配色、自定义 .pptx 母版导入、单页 AI 重写、演讲者备注与原生 .pptx 导出</sub>
</p>

<p align="center">
  <img alt="Studio 概念知识卡居中翻卡学习" src="./docs/screenshots/studio-flashcards.png" width="100%" />
  <sub>Studio 概念知识卡：单卡居中呈现与丝滑 3D 翻转学习，底部进度条与左右箭头快速切卡，背面直达原文出处</sub>
</p>

<p align="center">
  <img alt="Studio AI 问答自测与溯源解析" src="./docs/screenshots/studio-quiz.png" width="100%" />
  <sub>Studio AI 问答自测：右侧完整五大 Studio 生成入口，中栏单题居中作答、即时批改判分并附放大易读的原文溯源解析</sub>
</p>

---

### 4. 离线双链笔记与仿 Obsidian 关系图谱

- **本地标准文件，零格式锁定**：所有原始资料与 Markdown 笔记均以真实文件存于本地目录，支持分屏写作与 `[[双链]]` 互连，可直接用 Obsidian 打开或通过 Git 备份。
- **离线实时引力关系图谱**：无需联网即可将文档、笔记与 Studio 产物织成可视化圆形节点网络，支持缩放、自由拖拽并固定节点位置、悬停高亮关联邻居，点击尚未创建的双链还能一键建档。

---

### 5. 多厂商 AI 设置与个性化字体 / 多语言体验

- **开箱适配 13 家主流云端大模型**：涵盖国内主流平台（DeepSeek、通义千问、豆包、智谱 GLM、Kimi、MiniMax、小米 MiMo、腾讯混元、百度千帆、讯飞星火、硅基流动）与国际平台（OpenAI、Google Gemini），同时兼容自定义 OpenAI 接口（支持无密钥本地网关）。
- **向导式配置、任务分槽与密钥安全**：选厂商 → 输 Key 自动拉取可用模型 → 测试连通即可启用；支持按主对话 / 深度推理 / 视觉 / 向量任务槽位灵活分配，并内置 Token 用量与费用统计；全部 API Key 经 Windows 系统凭据管理器加密保存，工作区不留明文。
- **10 款主流字体 × 4 种全站语言 × 三档全局缩放**：
  - **10 款主流中英文字体**：在清爽精简的「应用设置」中内置宋体、思源黑体、思源宋体、微软雅黑、苹方/黑体、楷体、仿宋、霞鹜文楷、Inter、Roboto，提供对应语种的实时样字预览；在线自动按需加载 Google Fonts（含简 / 繁 / 日子集），离线无缝回退本机字体；
  - **4 种全站界面语言**：支持 **简体中文 / 繁體中文 / English / 日本語** 一键无刷新切换，完整覆盖大厅、加载过渡页、三栏工作台、AI 问候语、五大 Studio 弹窗与画布、关系图谱及 AI 设置全子界面；
  - **三档全局缩放**：提供 **标准（15px）/ 舒适大号（16.5px）/ 特大号（18px）** 三档字号与图标同步缩放。

<p align="center">
  <img alt="多厂商 AI 设置向导" src="./docs/screenshots/model-settings.png" width="100%" />
  <sub>多厂商 AI 设置向导：清晰分组展示国内外 13 家主流大模型官方图标，支持按需拉取模型与多槽位分配</sub>
</p>

---

## 技术栈概览

| 模块 | 主要技术 |
|---|---|
| 桌面端框架 | Tauri 2.0（Rust + Windows WebView2） |
| 前端界面 | React 19、TypeScript、Vite、Tailwind CSS、Radix UI、Zustand、TanStack Query |
| 编辑与预览组件 | CodeMirror 6（Markdown 双链编辑）、PDF.js（PDF 浏览）、本机原生 PPT 渲染桥接（PowerPoint → WPS → LibreOffice） |
| 后端与 AI 服务 | Python 3.11+、FastAPI、OpenAI 兼容网关、SQLite（本地全文索引）、Windows 凭据管理器 |
| 文档解析与导出 | PyMuPDF、`python-docx`、`python-pptx` |

---

## 本地运行指南

当前处于源码运行阶段，需要本地具备 **Python 3.11+** 与 **Node.js 20+**（如需启动原生 Windows 桌面窗口，还需安装 **Rust**）。

### 1. 启动后端服务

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

> 提示：高保真 PPT 幻灯片预览将自动按 **Microsoft PowerPoint → WPS Office → LibreOffice** 优先级调用本机已安装的办公软件，无需额外配置；若本机均未安装，预览区会给出安装引导并保留一键重新渲染，且不影响右侧 AI 溯源问答。

### 2. 启动前端或桌面窗口

```powershell
cd src/frontend
npm install

# 启动 Windows 原生桌面窗口（推荐）
npm run tauri dev

# 或仅在浏览器中打开（http://127.0.0.1:1420）
npm run dev
```

---

## 后续计划

- [x] **核心功能、学习工作台与现代岛屿式体验里程碑（`v0.0.1` ~ `v0.2.0`）**：已完成多本隔离大厅、多格式文档预览、本机原生高保真 PPT 批量渲染（PowerPoint → WPS → LibreOffice）、多章节均衡溯源问答、离线双链笔记与引力关系图谱、13 家主流大模型适配、10 款字体与 4 种语言全覆盖切换、应用内更新胶囊与 5 版本回退 UI；并在 **`v0.2.0`** 完成十大深度升级——Obsidian 式阅读/编辑合一 Live Preview（单回车自然换行、光标级语法显隐、粘贴图片/文件自动新建同级 `附件/` 归档并内联渲染）、笔记右键「导出为 PDF（图文完整同步至 Notes）」与「在文件夹中显示」、编辑器专属自定义右键菜单、标签页自由拖拽排序与 VSCode 式独立双栏分屏、聚焦学习的 3 大 Studio 引擎（概念知识卡 / 问答自测 / 层级思维导图）及仿 Antigravity 现代岛屿式布局。
- [ ] **独立 Windows 安装包交付（`v1.0.0`）**：封装独立后端运行环境与桌面静默安装替换器，推出免 Python / Rust 环境、支持自定义安装目录与一键自动更新/回退的 Windows `.exe` 安装程序。

---

## 开源致谢

本项目在设计过程中参考了以下优秀开源项目的理念：  
[pydantic-ai](https://github.com/pydantic/pydantic-ai) · [PageIndex](https://github.com/VectifyAI/PageIndex) · [Kotaemon](https://github.com/Cinnamon/kotaemon) · [open-notebook](https://github.com/lfnovo/open-notebook) · [SurfSense](https://github.com/MODSetter/SurfSense) · [rag-critic](https://github.com/samjanjua6/rag-critic) · [PPTAgent](https://github.com/icip-cas/PPTAgent)
