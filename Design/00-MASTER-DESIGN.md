# NotebookAssistant — 总体架构设计与工程蓝图 (Master Design)

> **版本**：v1.1  
> **日期**：2026-12-06  
> **工作区**：项目根目录（`./`，所有脚本、源码与配置一律以相对路径为主，严禁硬编码绝对路径）  
> **文档定位**：本项目最高层级的设计总纲与跨模块导航索引，供前后端**双对话并行开发**及后续各阶段验收使用。

---

## 1. 产品定位与核心目标

**NotebookAssistant** 是一款面向 Windows 的本地优先（Local-First）桌面知识工程软件，融合 **Google NotebookLM（低幻觉资料研读 + 引用溯源 + Studio 产物）** 与 **Obsidian（本地 Markdown 双链笔记 + 真实工程化目录树）** 的核心优势，采用独立桌面客户端形态，通过用户自有各大厂商 API Key 驱动。

### 核心设计原则
1. **两级统一整体体验**：启动即见 **Level 1 Notebook 大厅（Home Hub）**，卡片化管理全部笔记本；点击任意卡片平滑进入 **Level 2 单本 IDE 式三栏工作台**。各 Notebook 数据物理隔离，杜绝跨库串味。
2. **极低幻觉（Strict Grounding）**：左侧工程树支持显式勾选来源作用域（Source Scope）。Agent 严格仅基于勾选文件回答，每条核心断言绑定可点击的原文定位锚点（PDF 精确页码与坐标框高亮、Word 章节段落、PPT 幻灯片页码与备注、Markdown 标题与行号）；缺乏依据时强制显式拒答。
3. **电子版轻解析 + 视觉按需兜底**：普通电子版 Word（`.docx`）、PPT（`.pptx`）、PDF（`.pdf`）、Markdown（`.md`）使用本地轻量解析器高速提取结构与锚点；遇到扫描 PDF 页或复杂图表 PPT 页时，按需渲染单页图像调用云端多模态模型 API 识别并按 Hash 缓存，不强制安装重型本地 OCR/向量模型。
4. **Studio 产物闭环**：严格基于勾选来源生成**深度报告（`.md` / `.docx`）**、**原生可编辑 PPT（HTML 实时预览微调 → `.pptx` 编译导出）**、**知识卡片 / 闪卡 / 思维导图**，产物直接沉淀进当前 Notebook 工程目录，并可一键转为 Obsidian 笔记建立双链。
5. **多厂商 API Key 解耦路由**：原生适配 DeepSeek、小米 MiMo、OpenAI / ChatGPT 及任意 OpenAI-Compatible 厂商；按“主对话 / 深度推理 / 视觉兜底 / 可选 Embedding”四槽位独立配置，密钥全部托管于 **Windows Credential Manager（系统凭据管理器）**，磁盘零明文存储。
6. **先 `src/` 调试、后 `.exe` 打包**：开发期全程在 VSCode 中直接以源码热重载运行和断点调试；待完整功能验证通过后，于 Phase 3 再封装 Python Sidecar 并打包独立 Windows `.exe` 安装程序（NSIS/MSI）。

---

## 2. 总体三层架构

```mermaid
flowchart LR
    subgraph Desktop["Windows 桌面壳 (Tauri 2.0 + Rust)"]
        UI["React 19 + TS 三栏工作台 (WebView2)"]
        Native["原生文件选择 / 目录监听 notify / 托盘 / 进程守护"]
    end

    subgraph Engine["本地 AI 与文档引擎 (Python 3.13 + FastAPI)"]
        Gateway["多厂商 LLM 路由 (DeepSeek / MiMo / ChatGPT)"]
        Parser["多格式解析管线 (PyMuPDF / docx / pptx / md)"]
        Grounding["极低幻觉引擎 (全量直注 + 目录树导航 + FTS5 + Critic)"]
        Studio["Studio 生成器 (报告 / Deck JSON -> pptx / 卡片导图)"]
        Vault["Windows Credential Manager (keyring 密钥托管)"]
    end

    subgraph Data["本地全局工作区 (Local-First WorkspaceRoot)"]
        AppMeta[".app/registry.json & settings.json"]
        NB["notebooks/<notebook_id>/\n(sources/ + notes/ + studio/ + .notebook/index.sqlite)"]
    end

    UI <-->|"Tauri IPC"| Native
    UI <-->|"HTTP REST + SSE (127.0.0.1 + Bearer Token)"| Engine
    Native -.->|"文件系统变更事件"| UI
    Parser <--> NB
    Grounding <--> NB
    Studio --> NB
    Engine <--> AppMeta
```

### 技术栈总览

| 层级 | 技术选型 | 选型依据 |
|---|---|---|
| 桌面壳 | **Tauri 2.0** (Rust + Windows WebView2) | 复用 Windows 原生 WebView2，内存占用显著低于 Electron，原生系统集成好 |
| 前端工作台 | **React 19 + TypeScript + Vite + Tailwind CSS + shadcn/ui** | 完美复用工作区已安装的 `.agents/skills/ui-ux-pro-max` / `ui-styling` / `design-system` 技能 |
| 编辑器与预览 | **CodeMirror 6 / TipTap**（Markdown 双链）+ **PDF.js**（坐标高亮） | 支持 Obsidian 风格编辑、`[[双链]]` 与点击引用跳页高亮 |
| 后端服务 | **Python 3.11+ (3.13) + FastAPI + Uvicorn + Pydantic v2** | 使用独立 Conda 环境 **`NAenv`** 隔离依赖，不污染全局环境且自带 Swagger 调试 |
| 文档与产物引擎 | **PyMuPDF (`fitz`) + `python-docx` + `python-pptx` + `markitdown`** | 精准提取 PDF `bbox`、单页渲染 PNG、Word/PPT 表格与备注，并可编译原生可编辑 `.pptx` |
| Agent 框架 | **PydanticAI (`pydantic-ai`)** + 自研低幻觉校验状态机 | 极轻、强类型、原生支持所有 OpenAI-Compatible 模型与工具/结构化输出约束 |
| 本地存储 | **真实本地文件系统 + SQLite (WAL + FTS5)** + **Windows 凭据管理器** | 数据完全归用户所有，兼容 Obsidian 直接打开，单文件索引库便携无外部数据库依赖 |

---

## 3. 环境依赖与虚拟环境隔离规范

### 3.1 系统级前置依赖清单

| 组件 | 版本要求 | 适用阶段 | 隔离与安装方式 |
|---|---|---|---|
| **Python (Conda)** | `>= 3.11`（推荐 `3.13`） | Phase 1 起（后端必须） | 使用独立 Conda 环境 **`NAenv`**（`conda create -n NAenv python=3.13 -y`），通过 `conda activate NAenv` 或 `conda run -n NAenv python ...` 调用，不污染全局 base 环境 |
| **Node.js + npm** | Node `>= 20 LTS` + npm `>= 10` | Phase 1 起（前端必须） | 在 `src/frontend/` 下通过 `npm install` 安装至局部 `node_modules/` 并提交 `package-lock.json` |
| **Rust (`rustup` / `cargo`) + Windows MSVC Build Tools** | Rust Stable + VS C++ 构建工具 | 启动 Tauri 桌面窗口 (`npm run tauri dev`) 与 Phase 3 `.exe` 打包时必须 | 纯前端 UI 与联调期可先使用 `npm run dev` 暂不依赖 Rust；进入桌面壳调试前安装 `rustup` 与 MSVC 工具链 |
| **Windows WebView2 Runtime** | 系统内置（Win10/11 默认已装） | Tauri 运行与最终交付 | 无需额外打包 Chromium |

### 3.2 路径规范铁律（Relative-Path First）
1. **源码、脚本与配置文件中严禁硬编码绝对路径**（如盘符路径或个人用户名路径），统一基于项目根目录 `./` 或 `Path(__file__).resolve()` 推导相对路径。
2. 后端命令统一通过 Conda 环境名 **`NAenv`** 调用（`conda activate NAenv` 后直接用 `python`，或无激活直接 `conda run -n NAenv python ...`），无需写死任何本机解释器绝对路径。
3. 开发与测试阶段的默认数据工作区统一指向项目根目录下的相对路径 `./local_workspace`（已写入 `.gitignore`，不会误提交至 Git）；正式运行时由用户在桌面端动态选择工作区目录。

---

## 4. GitHub 开源参考项目清单

设计方案吸收了以下经过验证的开源项目思路（按模块取其所长，不引入冗余重框架）：

| 参考仓库 | 核心借鉴点 | 应用模块 |
|---|---|---|
| [pydantic/pydantic-ai](https://github.com/pydantic/pydantic-ai) | 类型安全的轻量 Agent 框架、强 Schema 约束输出与 OpenAI 协议兼容 | `03-AGENT-AND-STUDIO-DESIGN.md` |
| [VectifyAI/PageIndex](https://github.com/VectifyAI/PageIndex) | 无向量、基于文档层级目录树的推理式检索，解决大文档碎片切片丢上下文问题 | `03-AGENT-AND-STUDIO-DESIGN.md` |
| [Cinnamon/kotaemon](https://github.com/Cinnamon/kotaemon) | 混合检索架构 + PDF 原文坐标框（`bbox`）高亮溯源交互 | `02-DATA-STORAGE-SPEC.md`、`04-FRONTEND-AND-TAURI-DESIGN.md` |
| [lfnovo/open-notebook](https://github.com/lfnovo/open-notebook) | FastAPI NotebookLM 后端设计、Notebook 上下文隔离与多厂商模型配置 | `01-API-CONTRACT.md`、`03-AGENT-AND-STUDIO-DESIGN.md` |
| [MODSetter/SurfSense](https://github.com/MODSetter/SurfSense) | 本地优先多格式（PDF/DOCX/PPTX/MD）源管理与 Studio 报告/PPT/闪卡工作流 | `03-AGENT-AND-STUDIO-DESIGN.md` |
| [samjanjua6/rag-critic](https://github.com/samjanjua6/rag-critic) | 断言拆解 → 证据蕴含核验 → 改写/剔除无依据句的严苛防幻觉闭环 | `03-AGENT-AND-STUDIO-DESIGN.md` |
| [icip-cas/PPTAgent](https://github.com/icip-cas/PPTAgent) & [hugohe3/ppt-master](https://github.com/hugohe3/ppt-master) | 结构化大纲/版式 Schema → 模板驱动 `python-pptx` 原生可编辑幻灯片生成 | `03-AGENT-AND-STUDIO-DESIGN.md` |
| [microsoft/markitdown](https://github.com/microsoft/markitdown) | 轻量多格式转 Markdown 工具思路（作为辅助兜底参考） | `03-AGENT-AND-STUDIO-DESIGN.md` |

---

## 5. 源码仓库目录规范（`src/` 优先开发结构）

```text
./                                    # 项目根目录（根目录初始化 Git）
├── .agents/                          # 已安装的项目级 UI/UX Skills
├── .gitignore                        # 忽略构建产物、.venv、node_modules、local_workspace 与缓存
├── .vscode/                          # (Phase 1 创建) VSCode launch.json 与 tasks.json（全部使用 ${workspaceFolder} 相对路径）
├── Design/                           # 【单一事实源】前后端共享设计文档与接口/数据契约
│   ├── 00-MASTER-DESIGN.md           # 本文档：总纲、环境依赖、目录规范、并行开发与路线图
│   ├── 01-API-CONTRACT.md            # 前后端 REST / SSE / Tauri IPC 完整接口契约
│   ├── 02-DATA-STORAGE-SPEC.md       # 本地目录结构、JSON Schema、SQLite 完整 DDL 与密钥规范
│   ├── 03-AGENT-AND-STUDIO-DESIGN.md # 后端架构、虚拟环境、多格式解析、低幻觉 Agent 与 Studio 管线设计
│   └── 04-FRONTEND-AND-TAURI-DESIGN.md # 前端 UI 架构、依赖规范、编辑器/PDF 高亮与最终打包规范
├── geminidoc/                        # 项目进度日志 (update.md) 与上下文压缩记录 (context_compress.md)
├── local_workspace/                  # (开发期自动创建，已 gitignore) 默认测试用 Notebook 数据目录
└── src/                              # 业务源码根目录（开发期直接在 VSCode 运行与断点调试）
    ├── backend/                      # 【后端对话独占目录】Python FastAPI + AI/文档引擎（运行于 Conda 环境 NAenv）
    │   ├── pyproject.toml            # Python 依赖声明与版本约束
    │   ├── app/
    │   │   ├── main.py               # FastAPI 入口、中间件、生命周期、CORS 与异常统一封装
    │   │   ├── config.py             # 运行模式 (DEV/PROD)、端口、鉴权 Token 与相对默认工作区路径配置
    │   │   ├── api/                  # v1 路由层 (health, settings, notebooks, tree, chat, studio, jobs)
    │   │   ├── core/                 # 统一响应、错误码、安全路径校验、Windows keyring 密钥库
    │   │   ├── storage/              # WorkspaceRegistry、SQLite 连接池、DDL 迁移与原子文件写入
    │   │   ├── parsers/              # PDF(PyMuPDF)、DOCX、PPTX、MD 解析器与视觉兜底缓存器
    │   │   ├── retrieval/            # Token 预算路由、Zero-Loss 直注、PageIndex 目录树、FTS5 检索
    │   │   ├── agent/                # PydanticAI Grounded Agent、工具集、引用校验器、Critic 节点
    │   │   ├── providers/            # DeepSeek / MiMo / ChatGPT / 自定义 OpenAI-Compatible 路由
    │   │   └── studio/               # 深度报告、DeckSchema -> python-pptx 编译器、知识卡片/导图
    │   └── tests/                    # pytest 单元测试、文档解析基准集、低幻觉回归测试集
    └── frontend/                     # 【前端对话独占目录】React + TypeScript + Tauri 2.0 桌面壳
        ├── package.json
        ├── package-lock.json
        ├── vite.config.ts
        ├── tailwind.config.ts
        ├── src/                      # React 前端源码（大厅、三栏工作台、编辑器、PDF 高亮、API/SSE Client）
        └── src-tauri/                # Tauri 2.0 Rust 原生壳（开发期仅作窗口壳；Phase 3 接 Sidecar 打包）
            ├── Cargo.toml
            ├── tauri.conf.json
            └── src/
```

---

## 6. 双对话前后端并行开发协作指南

**结论：完全可以、且非常推荐开两个独立对话同步实现前端与后端。**  
由于 `src/backend/` 与 `src/frontend/` 物理目录彻底分离，且通信协议完全收口于 HTTP REST + SSE，只要遵守以下 4 条协作铁律，两个对话几乎零冲突：

1. **契约先行（Contract-First）**：
   - **后端对话**启动提示词：先阅读 `Design/00-MASTER-DESIGN.md`、`Design/01-API-CONTRACT.md`、`Design/02-DATA-STORAGE-SPEC.md`、`Design/03-AGENT-AND-STUDIO-DESIGN.md`，**严格只在 `src/backend/` 下开发**。
   - **前端对话**启动提示词：先阅读 `Design/00-MASTER-DESIGN.md`、`Design/01-API-CONTRACT.md`、`Design/02-DATA-STORAGE-SPEC.md`、`Design/04-FRONTEND-AND-TAURI-DESIGN.md` 及 `.agents/skills/ui-ux-pro-max/SKILL.md`，**严格只在 `src/frontend/` 下开发**。
   - 双方严禁单方面更改 `01-API-CONTRACT.md` 中的 URL、字段名、错误码或 SSE 事件名；若需新增/调整字段，先统一更新 `01-API-CONTRACT.md` 再同步另一对话。
2. **Git 分支隔离（强烈建议）**：
   - `main`：存放已验证的契约文档与合并后的稳定里程碑；
   - `feat/backend`：后端对话专属分支；
   - `feat/frontend`：前端对话专属分支；
   - 每完成一个 Phase 的小里程碑，先联调通过再合并回 `main`。
3. **独立调试与无缝联调（VSCode 开发模式，不提前打包 `.exe`）**：
   - **后端独立调试**：在 `src/backend/` 中激活 Conda 环境 `NAenv` 运行 `conda run -n NAenv --no-capture-output python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 18765`（环境变量 `NOTEBOOK_DEV_MODE=1`、`NOTEBOOK_API_TOKEN=dev-local-token`、默认相对工作区 `../../local_workspace`），打开 `http://127.0.0.1:18765/docs` 即可通过 Swagger 交互式验证所有接口，并运行 `conda run -n NAenv python -m pytest -v`。
   - **前端独立开发（Mock 模式）**：在后端尚未就绪（或未安装 Rust）时，前端设置 `VITE_USE_MOCK=1`，执行 `npm run dev` 使用严格匹配 `01-API-CONTRACT.md` 的本地 Mock Adapter 独立开发并验收 UI。
   - **前后端实时联调**：设置 `VITE_USE_MOCK=0`、`VITE_API_BASE_URL=http://127.0.0.1:18765`、`VITE_API_TOKEN=dev-local-token`，在 VSCode 中同时启动 Uvicorn 与 `npm run dev`（或安装 Rust 后运行 `npm run tauri dev` 弹出原生 Windows 桌面窗口）实时断点联调。
4. **共享文件提醒**：
   - 两个对话若同时修改 `geminidoc/update.md` 可能出现轻度行冲突，建议每次里程碑结束时错峰追加记录；同目录并行时禁止擅自执行 `git checkout` 切换分支。

---

## 7. VSCode 调试期 vs 最终独立 `.exe` 打包策略

| 阶段 | 运行形态 | Python 后端启动方式 | 前端启动方式 | 打包动作 |
|---|---|---|---|---|
| **Phase 1 & Phase 2（全部功能开发与联调）** | VSCode 源码调试 | `src/backend` 内使用 Conda `NAenv`（`conda activate NAenv` + `python -m uvicorn ... --reload`）启动 | `npm run dev`（无 Rust 即可开发）/ 安装 Rust 后 `npm run tauri dev` | **完全不打包 `.exe`** |
| **Phase 3（完整功能验收通过后）** | 独立 Windows 桌面安装包 | 基于 Conda `NAenv` 用 PyInstaller / Nuitka 打包为 Tauri Sidecar 可执行文件 | `npm run tauri build` 生成单一 NSIS `.exe` / `.msi` 安装包 | **功能全部稳定后再统一执行** |

---

## 8. 分阶段实施路线图

### Phase 1：MVP 核心闭环（可运行、可溯源、低幻觉）
- **后端 (`src/backend/`)**：FastAPI 骨架 + Bearer 鉴权 + Windows `keyring` 密钥托管；Workspace Registry 与单本 `.notebook/index.sqlite` 初始化；电子版 PDF/DOCX/PPTX/MD 解析器 + SQLite FTS5；DeepSeek/MiMo/ChatGPT 统一路由；PydanticAI **全量直注（Zero-Loss）+ 强制引用校验** SSE 流式对话。
- **前端 (`src/frontend/`)**：用 `ui-ux-pro-max` 确立设计 Token 与主题；Level 1 Notebook 大厅；Level 2 三栏工作台（工程树 + Source Scope 勾选 + Markdown 编辑器 + PDF.js 原文 `bbox` 高亮跳转 + Ask 溯源问答气泡与“一键存为笔记”）；全局 API Key 与四槽位设置弹窗。
- **联调验收标准**：VSCode 中一键启动前后端，新建 Notebook → 导入 1 份 PDF + 1 份 Word + 1 份 PPT → 勾选来源提问 → 点击回答中的 `[1]` 精准跳转并高亮 PDF 原文 → 提一个文档外问题触发严格拒答。

### Phase 2：Studio 产物三件套 + 超大文档与视觉兜底
- **后端**：上线 PageIndex 风格目录树推理检索工具（应对超窗口大资料库）与 `rag-critic` 风格严苛核查模式开关；PDF/PPT 扫描页与图表页按需转图 + 多模态视觉兜底与 Hash 缓存；完整实现 Studio 管线（两阶段深度报告 + `.docx` 导出、`DeckSchema` → `python-pptx` 原生导出、知识卡片/思维导图）。
- **前端**：Studio Tab 交互面板；深度报告大纲审阅编辑与流式阅读器；HTML 幻灯片实时预览、单页微调、局部重写与 `.pptx` 一键导出；知识卡片翻卡复习墙、导图缩放视图与“一键沉淀到 `notes/`”；扫描页视觉解析费用确认弹窗与 Token 用量统计面板。

### Phase 3：Obsidian 深度体验 + 独立 Windows `.exe` 交付
- **前后端增强**：双链关系图谱（Graph View）、跨 Notebook 全局检索、自定义企业/学术 `.pptx` 母版导入、可选云端 Embedding 混合召回。
- **工程打包**：完善 Tauri Rust Sidecar 随机端口分配 + 一次性 Token 注入 + 心跳守护与优雅退出回收；将 Python 引擎打包嵌入 Tauri，编译独立 Windows `.exe` 安装包并在干净 Windows 环境验收安装与零残留退出。

---

## 9. 设计文档导航

- [01-API-CONTRACT.md](./01-API-CONTRACT.md) — **必读（前后端共享）**：连接握手、统一响应/错误码、全量 REST 接口 Schema、SSE 流式事件协议、Tauri IPC 命令清单
- [02-DATA-STORAGE-SPEC.md](./02-DATA-STORAGE-SPEC.md) — **必读（前后端共享）**：全局目录与单本工程树规范、JSON 配置文件 Schema、SQLite 完整建表 DDL、密钥托管与原子写入规范
- [03-AGENT-AND-STUDIO-DESIGN.md](./03-AGENT-AND-STUDIO-DESIGN.md) — **后端实现详设**：解析管线、视觉兜底、PydanticAI 低幻觉引擎、多厂商路由、Studio 报告/PPTX/卡片实现与 `pytest` 评测方案
- [04-FRONTEND-AND-TAURI-DESIGN.md](./04-FRONTEND-AND-TAURI-DESIGN.md) — **前端实现详设**：UI 设计系统、大厅与三栏组件架构、编辑器/PDF 高亮机制、API/SSE/Mock 封装、VSCode 调试与最终打包流程
