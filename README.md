<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./src/frontend/public/logo-na-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./src/frontend/public/logo-na-light.svg" />
  <img alt="NotebookAssistant NA Logo" src="./src/frontend/public/logo-na-light.svg" width="88" height="88" />
</picture>

# NotebookAssistant

**面向 Windows 的本地优先（Local-First）知识工程桌面工作台**  
融合 **NotebookLM 式极低幻觉来源研读与溯源** × **Obsidian 式本地工程目录树与双链笔记** × **多厂商自有 API Key**

[![Version](https://img.shields.io/badge/version-v0.0.1-2563EB.svg)](#路线图)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB.svg)](#后端启动conda-naenv)
[![React](https://img.shields.io/badge/React-19%20%2B%20TypeScript-61DAFB.svg)](#前端与桌面窗口启动)
[![Tauri](https://img.shields.io/badge/Tauri-2.0-24C8D8.svg)](#技术栈)

</div>

---

## 核心特性

- **两级统一桌面体验**：启动即见 **Level 1 Notebook 大厅**（卡片网格、标签/置顶筛选与跨本 `Ctrl+K` 全局检索），点击平滑进入 **Level 2 单本 IDE 式三栏工作台**，各 Notebook 索引与对话物理隔离，杜绝跨库串味。
- **工程化本地目录树（Local-First）**：所有原始资料（`sources/`）、Markdown 笔记（`notes/`）与产物（`studio/`）均以真实文件落盘，天然兼容 Obsidian 直接打开与 Git 管理；SQLite（WAL + FTS5 trigram）仅作单本可重建索引库。
- **多格式本地文档解析**：原生支持解析电子版 **PDF**（提取页码、TOC 与归一化坐标框 `bbox`，自动检测扫描页）、**Word（`.docx`）**（标题层级与 Markdown 表格）、**PPT（`.pptx`）**（正文、表格与演讲者备注）与 **Markdown（`.md`）**（Frontmatter 与 `[[双链]]`）。
- **极低幻觉来源溯源（Strict Grounding）**：左侧项目树显式勾选来源作用域（Source Scope）；回答严格限定在勾选文档内，支持全量原文直注（Zero-Loss）与 FTS5 混合检索自动切换、流式锚点重写校验（剔除伪造引用）及点击引用气泡 `[1]` 联动中栏 PDF 跳页高亮；缺乏依据时强制显式拒答。
- **多厂商 API Key 路由与安全托管**：开箱预置 **DeepSeek**（支持 `deepseek-reasoner` 思考链折叠展示）、**小米 MiMo**、**OpenAI / ChatGPT** 及任意 OpenAI-Compatible 端点；全部密钥通过 `keyring` 托管于 **Windows Credential Manager（系统凭据管理器）**，磁盘零明文存储。
- **精致桌面交互**：采用 Minimalism & Swiss Style 浅色纸张 / 深色护眼双主题、方案 B3 钢笔花体 `NA` 矢量徽标与首帧零 JS 依赖的手写闪光开屏动画。

---

## 系统架构

```mermaid
flowchart LR
    subgraph Desktop["Windows 桌面端 (Tauri 2.0 + React 19 / TS)"]
        UI["Level 1 大厅 & Level 2 三栏工作台\n(工程树 / CodeMirror 6 + PDF.js / Ask & Studio)"]
        IPC["Tauri 原生桥接 (文件选择 / 目录监听 notify)"]
    end

    subgraph Engine["本地 AI 与文档引擎 (Python FastAPI)"]
        Parser["多格式解析器\n(PyMuPDF / python-docx / python-pptx / MD)"]
        Agent["低幻觉溯源 Agent\n(PydanticAI + Zero-Loss / FTS5 + 引用校验)"]
        Router["多厂商 LLM 路由\n(DeepSeek / MiMo / ChatGPT / Custom)"]
        Vault["Windows Credential Manager (keyring)"]
    end

    subgraph Storage["Local-First 本地工作区"]
        Files["notebooks/<id>/ (sources · notes · studio)"]
        DB[".notebook/index.sqlite (WAL + FTS5)"]
    end

    UI <-->|"HTTP REST + SSE (127.0.0.1 + Bearer Token)"| Engine
    UI <-->|"Tauri IPC"| IPC
    Parser <--> Files
    Agent <--> DB
    Router <--> Vault
```

### 技术栈

| 层级 | 核心技术 |
|---|---|
| 桌面壳 | Tauri 2.0 (Rust + Windows WebView2) |
| 前端工作台 | React 19、TypeScript、Vite、Tailwind CSS、Radix UI / shadcn、Zustand、TanStack Query |
| 编辑与文档预览 | CodeMirror 6（Markdown 与 `[[双链]]`）、PDF.js（归一化 `bbox` 脉冲高亮） |
| 后端引擎 | Python 3.11+ (3.13)、FastAPI、Uvicorn、Pydantic v2、PydanticAI、SSE |
| 解析与存储 | PyMuPDF (`fitz`)、`python-docx`、`python-pptx`、SQLite (WAL + FTS5 trigram)、Windows `keyring` |

---

## 仓库目录结构

```text
.
├── README.md
├── .gitignore
└── src/
    ├── backend/                  # Python FastAPI 后端与文档/Agent 引擎
    │   ├── pyproject.toml        # 后端依赖声明
    │   ├── app/                  # api / agent / core / parsers / providers / retrieval / storage
    │   └── tests/                # pytest 自动化测试套件 (31 tests)
    └── frontend/                 # React + TypeScript 前端与 Tauri 2.0 桌面壳
        ├── package.json
        ├── index.html            # 内联 B3 手写闪光开屏动画与自适应 Favicon
        ├── public/               # B3 钢笔花体矢量 Logo (light / dark / favicon)
        ├── src/                  # HomeHub / Workbench / API & SSE Client / Mock Adapter / Vitest
        └── src-tauri/            # Tauri 2.0 Rust 壳源码与多尺寸 Windows 图标 (.png / .ico)
```

---

## 本地开发快速启动

开发阶段直接在 VSCode 源码模式下运行和调试（默认数据目录为项目根目录下的 `./local_workspace`，已在 `.gitignore` 中忽略）。

### 前置依赖
- **Python `>= 3.11`**（推荐使用 Conda 创建独立环境 `NAenv`）
- **Node.js `>= 20 LTS`** + **npm `>= 10`**
- **Rust (`rustup` / `cargo`)** + **Visual Studio C++ Build Tools**（仅运行 `npm run tauri dev` 原生桌面窗口或后续打包 `.exe` 时需要；纯浏览器 `npm run dev` 调试无需 Rust）

### 1. 后端启动（Conda `NAenv`）

```powershell
cd src/backend

# 首次创建并安装开发依赖
conda create -n NAenv python=3.13 -y
conda activate NAenv
python -m pip install --upgrade pip
python -m pip install -e ".[dev]"

# 运行后端自动化测试
python -m pytest -v

# 启动本地开发服务（支持热重载与 Swagger 调试）
$env:NOTEBOOK_DEV_MODE="1"
$env:NOTEBOOK_API_TOKEN="dev-local-token"
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 18765
```

启动后可访问 `http://127.0.0.1:18765/docs` 查看与调试全部 API。

### 2. 前端与桌面窗口启动

```powershell
cd src/frontend

# 首次安装局部依赖
npm install

# 方式 A：浏览器开发调试（默认 .env.development 中 VITE_USE_MOCK=1 为独立 Mock 预览；改为 0 即直连本地 18765 后端）
npm run dev

# 方式 B：启动原生 Windows Tauri 桌面窗口（需本机已装 Rust + MSVC）
npm run tauri dev

# 类型检查、单元测试与构建验收
npm run typecheck
npm test
npm run build
```

---

## 安全与隐私说明

- **本地数据主权**：所有原始文档、Markdown 笔记与对话记录均仅存于你本机工作区，无第三方云端托管。
- **密钥零明文落盘**：各大厂商 API Key 均通过 Python `keyring` 加密写入 **Windows 凭据管理器**，前端与磁盘配置文件中绝不回显或保存明文密钥。
- **安全删除与路径防越界**：文件操作强制限制在当前 Notebook 目录边界内，删除默认移入 Windows 回收站。

---

## 路线图

- [x] **Phase 1（`v0.0.1` MVP）**：两级视图大厅与三栏工作台、PDF/Word/PPT/MD 解析、SQLite WAL + FTS5、Windows 凭据管理器托管多厂商 API Key、Zero-Loss 低幻觉流式溯源与 PDF `bbox` 跳页高亮、方案 B3 矢量徽标与手写闪光开屏动画。
- [ ] **Phase 2（Studio 与大文档进阶）**：深度报告两阶段生成与 `.docx` 导出、PPT 结构化大纲预览微调与 `python-pptx` 原生导出、知识卡片与思维导图、扫描 PDF 多模态视觉按需兜底、PageIndex 目录树多步检索与严苛 Critic 核查开关。
- [ ] **Phase 3（深度知识库与独立交付）**：双向链接图谱（Graph View）、跨本全局检索增强、自定义 `.pptx` 母版导入、Python Sidecar 封装与独立 Windows `.exe`（NSIS/MSI）安装包构建。

---

## 开源致谢与灵感参考

本项目在架构设计中吸收了以下优秀开源项目的工程思路：  
[pydantic-ai](https://github.com/pydantic/pydantic-ai) · [PageIndex](https://github.com/VectifyAI/PageIndex) · [Kotaemon](https://github.com/Cinnamon/kotaemon) · [open-notebook](https://github.com/lfnovo/open-notebook) · [SurfSense](https://github.com/MODSetter/SurfSense) · [rag-critic](https://github.com/samjanjua6/rag-critic) · [PPTAgent](https://github.com/icip-cas/PPTAgent)
