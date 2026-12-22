<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./src/frontend/public/logo-na-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./src/frontend/public/logo-na-light.svg" />
  <img alt="NotebookAssistant NA Logo" src="./src/frontend/public/logo-na-light.svg" width="88" height="88" />
</picture>

# NotebookAssistant

**面向 Windows 的本地优先 AI 笔记本与知识研读工作台**  
离线时，它是清爽的双链笔记与多格式文档库；联网接入你自己的大模型 API Key 后，即可开启严控来源的 AI 溯源问答与五大 Studio 知识创作工具。

[![Version](https://img.shields.io/badge/version-v0.0.11-47728A.svg)](#后续计划)
[![Windows](https://img.shields.io/badge/Platform-Windows-0078D6.svg)](#本地运行指南)
[![Tauri](https://img.shields.io/badge/Tauri-2.0-24C8D8.svg)](#技术栈概览)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB.svg)](#技术栈概览)

</div>

---

## 界面预览

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/screenshots/home-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/screenshots/home-light.png" />
    <img alt="NotebookAssistant 笔记本大厅" src="./docs/screenshots/home-light.png" width="100%" />
  </picture>
  <sub><b>笔记本大厅</b>：支持浅色 / 深色双模式、顶栏实时跨本检索与个性化风景封皮笔记本卡片</sub>
</p>

| 三栏溯源研读工作台（资料阅读 + AI 溯源问答） | Studio 知识创作与 16:9 幻灯片实时编辑 |
| :---: | :---: |
| ![三栏溯源研读工作台](./docs/screenshots/workbench-ask.png) | ![Studio 幻灯片画布](./docs/screenshots/workbench-studio.png) |

| 多厂商 AI 设置向导（支持 13 家主流云端模型） | 深色护眼模式大厅 |
| :---: | :---: |
| ![多厂商 AI 设置向导](./docs/screenshots/model-settings.png) | ![深色模式大厅](./docs/screenshots/home-dark.png) |

---

## 核心功能

### 1. 笔记本大厅与个性化管理
- **多本独立隔离**：按课程、项目或研究主题分别创建笔记本，每本的资料、笔记、对话与 Studio 产物彼此完全隔离，互不干扰。
- **风景封皮与标签整理**：内置 5 款淡雅水彩风景封面，也支持上传本地图片作为自定义封皮；支持标签筛选、置顶、归档管理。
- **跨本全局搜索**：在顶栏直接输入关键词（或按 `Ctrl+K`），即可快速检索所有笔记本内的文档与笔记并一键直达。

### 2. 多格式资料导入与内置高保真阅读
- **拖拽即入库**：直接从 Windows 资源管理器把文件拖入左侧目录树即可导入，原生支持 **PDF**、**Word（`.docx`）**、**PPT（`.pptx`）** 与 **Markdown（`.md`）**。
- **内置 PPT 渲染引擎**：导入 `.pptx` 后自动完成预渲染，无需依赖本机安装 PowerPoint 或 WPS 即可查看原版幻灯片效果，并支持高清查看内嵌配图。
- **沉浸式文档阅读**：PDF 支持自适应窗口宽度、页码/章节目录快速跳页与多标签页并行浏览。

### 3. 严控来源的 AI 溯源问答（Ask）
- **指哪答哪，拒绝胡编**：在左侧勾选本次参考的资料范围，AI 仅依据所选内容回答问题；资料中没有依据时会主动说明，显著降低模型幻觉。
- **点击角标直达原文页码**：回答中的关键结论附带 `[1]`、`[2]` 等来源标注，点击即可在中间画布精准跳转到对应文档页码并高亮提示。
- **贴心的对话体验**：
  - 支持在输入框直接切换已配置的 AI 模型、折叠查看思考过程；
  - 流式输出期间可随时向上滚动回看前文，不会被强制拉回底部；
  - 每次进入笔记本默认开启干净的新对话，AI 会根据首句提问自动生成会话标题，同时完整保留历史记录随时切换。

### 4. 五大 Studio 知识创作工具
在右侧 Studio 面板中，5 项工具均支持填写**侧重内容**并自由挑选**参考来源**；点击生成后在后台静默运行（带流光加载卡片提示），不打断你当前的阅读或笔记编辑，生成完毕后右上角弹窗提醒并亮起未读标记：

- **深度研读报告**：先整理可编辑的大纲，再生成结构完整、附带原文出处的深度长文，支持一键导出 Word（`.docx`）或 PDF。
- **演示文稿 PPT**：逐页生成 16:9 图文幻灯片，提供多种配色主题，支持在线修改文字、让 AI 重写单页，还能导入学校或企业的 `.pptx` 母版并导出原生可编辑 PPT 文件。
- **概念知识卡**：自动提炼资料中的核心术语与要点，中栏单卡居中呈现，点击可体验丝滑 3D 翻转查看解析与原文页码，适合碎片化复习。
- **AI 问答自测**：可自定义出题数量（1–20 题）与题型（**单选题 / 多选题 / 填空题**），单题居中左右切换作答，提交后即时自动判分并给出放大易读的原文溯源解析。
- **层级思维导图**：将复杂资料梳理为清晰的树状脉络，默认收起按需平滑展开，支持鼠标滚轮直接缩放、空白处左键自由拖拽，点击节点即可跳回原文档出处。

> 所有 Studio 生成的报告、卡片、导图与自测题，均可一键转存为个人 Markdown 笔记，长期沉淀到你的知识库中。

### 5. 双链笔记与仿 Obsidian 关系图谱（离线可用）
- **本地标准文件存储**：所有原始资料与 Markdown 笔记均以真实文件存放在本地目录中，支持分屏写作与 `[[双链]]` 互连，可直接用 Obsidian 打开或通过 Git 备份，没有封闭格式锁定。
- **交互式关系图谱**：完全离线可用，将资料、笔记与 Studio 产物以圆形节点与实时引力/斥力网络呈现；支持拖动并固定节点位置、悬停高亮关联节点，点击尚未创建的双链还能一键建档。

### 6. 灵活的 AI 设置与本地隐私保护
- **开箱适配 13 家主流云端大模型**：涵盖国内主流平台（DeepSeek、通义千问、豆包、智谱 GLM、Kimi、MiniMax、小米 MiMo、腾讯混元、百度千帆、讯飞星火、硅基流动）与国际平台（OpenAI、Google Gemini），同时兼容自定义接口。
- **向导式配置**：选定厂商 → 输入 API Key 自动获取可用模型列表 → 选择模型并测试连通 → 保存启用；支持按不同任务（问答、深度生成、向量检索）灵活分配模型，并内置 Token 用量统计。
- **隐私与安全**：所有 API Key 均通过 Windows 系统凭据管理器加密保存，磁盘不留明文；全部文档、笔记与对话记录均仅存于本机。

### 7. 清爽舒适的桌面体验
- 一体化无边框顶栏与精致窗口控制，支持浅色 / 深色主题随时切换；
- 提供**标准 / 舒适大号 / 特大号**三档全局字号与图标缩放，长时间阅读写作更护眼。

---

## 技术栈概览

| 模块 | 主要技术 |
|---|---|
| 桌面端框架 | Tauri 2.0（Rust + Windows WebView2） |
| 前端界面 | React 19、TypeScript、Vite、Tailwind CSS、Radix UI、Zustand、TanStack Query |
| 编辑与预览组件 | CodeMirror 6（Markdown 双链编辑）、PDF.js（PDF 浏览）、内置裁剪版 LibreOffice（PPT 渲染） |
| 后端与 AI 服务 | Python 3.11+、FastAPI、PydanticAI、SQLite（本地全文索引）、Windows 凭据管理器 |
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

> 可选：如需启用内置 PPT 原版渲染引擎，可从本机 LibreOffice 裁剪打包一次：`python scripts/bundle_libreoffice.py --source "<你的 LibreOffice 路径>"`。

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

- [x] **核心功能与体验打磨（`v0.0.1` ~ `v0.0.11`）**：已完成多本隔离大厅、多格式文档预览、AI 溯源问答、五大 Studio 创作工具、离线双链笔记与关系图谱、13 家主流大模型适配及桌面端视觉精修。
- [ ] **独立 Windows 安装包交付**：封装独立后端运行环境，推出免配置一键安装的 Windows `.exe` 安装程序。

---

## 开源致谢

本项目在设计过程中参考了以下优秀开源项目的理念：  
[pydantic-ai](https://github.com/pydantic/pydantic-ai) · [PageIndex](https://github.com/VectifyAI/PageIndex) · [Kotaemon](https://github.com/Cinnamon/kotaemon) · [open-notebook](https://github.com/lfnovo/open-notebook) · [SurfSense](https://github.com/MODSetter/SurfSense) · [rag-critic](https://github.com/samjanjua6/rag-critic) · [PPTAgent](https://github.com/icip-cas/PPTAgent)
