<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./src/frontend/public/logo-na-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./src/frontend/public/logo-na-light.svg" />
  <img alt="NotebookAssistant NA Logo" src="./src/frontend/public/logo-na-light.svg" width="88" height="88" />
</picture>

# NotebookAssistant

**面向 Windows 的本地优先（Local-First）知识工程桌面工作台**  
融合 **NotebookLM 式极低幻觉来源研读与 Studio 产物** × **Obsidian 式本地工程目录树与双链笔记** × **多厂商自有 API Key**

[![Version](https://img.shields.io/badge/version-v0.0.11-47728A.svg)](#路线图)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB.svg)](#1-后端启动conda-naenv)
[![React](https://img.shields.io/badge/React-19%20%2B%20TypeScript-61DAFB.svg)](#2-前端与桌面窗口启动)
[![Tauri](https://img.shields.io/badge/Tauri-2.0-24C8D8.svg)](#技术栈)

</div>

---

## 界面预览

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/screenshots/home-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/screenshots/home-light.png" />
    <img alt="NotebookAssistant 笔记本大厅" src="./docs/screenshots/home-light.png" width="100%" />
  </picture>
  <sub><b>Level 1 笔记本大厅</b>：纯净白底 / 深色双模式自适应，居中欢迎横幅、顶栏就地直输全局检索与精装书封风格笔记本卡片</sub>
</p>

| 三栏溯源研读工作台（Ask 问答 + 思考过程 + 严苛核查） | Studio 产物引擎与 16:9 幻灯片实时编辑画布 |
| :---: | :---: |
| ![三栏溯源研读工作台](./docs/screenshots/workbench-ask.png) | ![Studio 幻灯片画布](./docs/screenshots/workbench-studio.png) |

| 多厂商云端大模型配置向导（13 家国内外主流模型官方 Logo） | 深色护眼模式大厅 |
| :---: | :---: |
| ![多厂商大模型配置向导](./docs/screenshots/model-settings.png) | ![深色模式大厅](./docs/screenshots/home-dark.png) |

---

## 核心特性

- **两级统一桌面体验**：启动即见 **Level 1 Notebook 大厅**（卡片网格、标签/置顶筛选与跨本 `Ctrl+K` 全局检索），点击平滑进入 **Level 2 单本 IDE 式三栏工作台**；各 Notebook 索引、对话与 Studio 产物物理隔离，杜绝跨库串味。
- **工程化本地目录树与双链关系图谱（Local-First · 离线完整可用）**：所有原始资料（`sources/`）、Markdown 笔记（`notes/`）与 Studio 产物（`studio/`）均以真实文件落盘，天然兼容 Obsidian 直接打开与 Git 管理；SQLite（WAL + FTS5 trigram）仅作单本可重建索引库，配合 Tauri `notify` 实时监听磁盘文件变动；内置 100% 离线可用的 **Obsidian 双链关系图谱（Graph View）**，聚合笔记 `[[双链]]`、来源资料、Studio 溯源与未建孤立节点，支持缩放拖拽、一阶邻居高亮、筛选直达与孤立双链一键建档。
- **多格式文档解析与高保真原生预览**：原生解析电子版 **PDF**（虚拟化按需渲染 + 自适应宽度 Fit-Width + 章节/页码目录）、**Word（`.docx`）**（标题层级与 Markdown 表格）、**PPT（`.pptx`）**（支持自包含裁剪内置 LibreOffice 无头渲染引擎，独占导出 SHA-256 缓存高保真幻灯片，脱离宿主机 Office/WPS 依赖；同步提取跨页去重内嵌配图支持灯箱放大与结构化图文视图无缝切换）与 **Markdown（`.md`）**（Frontmatter 与 `[[双链]]`）；支持 Tauri 2.0 操作系统原生文件拖拽直接导入左栏。
- **三层极低幻觉溯源（Strict Grounding）**：左侧工程树显式勾选来源作用域（Source Scope）；回答严格限定在勾选文件内，支持 **Zero-Loss 全量原文直注 ↔ PageIndex 目录树多步翻页 + FTS5 / 可选 Embedding RRF 混合召回** 自适应切换（可选配置大厂 Embedding API，纯标准库余弦相似度计算且向量全存本机 SQLite，未配置或离线异常时 100% 零调用无感回退本地 FTS5）、**页级聚合锚点与出处去重**（点击 `[1]` 气泡联动中栏柔和整页定位高亮，拒绝同页刷屏）、独立无延迟 `ChatComposer` 输入区，以及可选 **`rag-critic` 严苛核查审计**与无依据强制拒答。
- **Studio 产物三件套（四画布实时交互 + 自定义母版）**：
  - **深度研读报告**：两阶段大纲审阅编辑 → 分节流式溯源撰写 → 一键导出规整 `.docx` / `.pdf` 或转存为 Obsidian 笔记；
  - **演示文稿 PPT**：强约束 `DeckSchema` 逐页 SSE 推送（7 种版式 × 3 套内置主题）→ 中栏 16:9 HTML 幻灯片实时预览、行内微调与单页 AI 重写 → 支持导入与安全套用**自定义企业/学术 `.pptx` 母版**（完整保留母版背景、页眉页脚与 Logo）并编译原生可编辑 `.pptx`，直接调用本机 PowerPoint / WPS 打开；
  - **知识卡片与思维导图**：概念卡网格、3D 翻转问答闪卡自测、跨文档对比矩阵及可缩放交互式 SVG 层级思维导图，每项均带原文档出处直达链接并支持一键沉淀至 `notes/`。
- **独立「应用设置」与「大模型设置」渐进式向导**：
  - 顶栏清晰分离 **应用设置**（外观主题、工作区目录、低幻觉与视觉默认阈值）与 **大模型设置**（已建模型列表、任务槽位路由、Token 用量与预估费用）；
  - 大模型配置采用 **已建列表 → `+ 新建大模型设置` 选择厂商 → 输入 Key 实时拉取可用模型（`/models/fetch`，自动区分对话/推理/音频/向量类别）→ 下拉选定模型测试连通 → 保存** 流畅向导；
  - 原生适配 **13 家主流云端大模型与真实官方产品 Logo**（国内：**DeepSeek**、**通义千问 · 阿里云百炼**、**豆包 · 火山方舟 Ark**、**智谱 BigModel GLM**、**Kimi · 月之暗面**、**MiniMax**、**小米 MiMo**、**腾讯混元**、**百度千帆 · 文心**、**讯飞星火**、**硅基流动**；国际：**OpenAI / ChatGPT**、**Google Gemini**）及任意 OpenAI-Compatible 端点，支持国内/国际/套餐多端点一键切换、Gemini `models/` 前缀清洗、百炼 Embedding 10 条分批与流式 `temperature` 自动容错；全部密钥通过 `keyring` 加密托管于 **Windows Credential Manager（系统凭据管理器）**，磁盘零明文存储。
- **纯净极简桌面交互与个性化视觉**：高保真 3D 立体矢量 SVG 文件类型徽章（`PDF` / `DOCX` / `PPTX` / `MD` / `XLSX` / Studio 全系列统一）、纯净白底与深蓝护眼双模式、全局舒适**宋体**字阶与三档实时字号/图标缩放（标准 `15px` / 舒适大号 `16.5px` 默认 / 特大号 `18px`）、方案 B3 钢笔花体 `NA` 矢量徽标与开屏动画、精装书封风格笔记本卡片、顶栏就地直输内联下拉全局检索、设置弹窗 `ResizeObserver` 平滑动态高度伸缩与淡入淡出、8-bit 极简纯白像素猫头形象（常态眨眼 / 思考戴蓝白学士帽 4 帧轮播 + 15 句分时段问候语）、流式生成智能防拉底滚动、默认新建对话与 AI 首句自动命名，以及全栈时间/空间性能优化。

---

## 系统架构

```mermaid
flowchart LR
    subgraph Desktop["Windows 桌面端 (Tauri 2.0 + React 19 / TS)"]
        UI["Level 1 大厅 & Level 2 三栏工作台\n(工程树 / Markdown + PDF.js + Graph View + Studio 四画布 / Ask & Studio)"]
        Settings["独立双设置体系\n(应用设置 / 大模型设置向导 + 四槽位 + 用量统计)"]
        IPC["Tauri 原生桥接 (文件选择 / 默认软件打开 / 目录监听 notify)"]
    end

    subgraph Engine["本地 AI 与文档引擎 (Python FastAPI)"]
        Parser["多格式解析 & 视觉兜底\n(PyMuPDF / docx / pptx / MD + vision_cache)"]
        Agent["低幻觉溯源 Agent\n(PydanticAI + Zero-Loss / PageIndex + FTS5·RRF / Critic)"]
        Studio["Studio 生成管线\n(报告 .docx·.pdf / DeckSchema + 自定义母版 -> .pptx / 卡片导图)"]
        Router["多厂商 LLM 路由 & 动态 /models/fetch\n(国内 11 家大厂 + OpenAI + Gemini + Custom)"]
        Vault["Windows Credential Manager (keyring)"]
    end

    subgraph Storage["Local-First 本地工作区"]
        Files["notebooks/<id>/ (sources · notes · studio/templates)"]
        DB[".notebook/index.sqlite (WAL + FTS5 + wikilinks + vision_cache + unit_embeddings)"]
    end

    UI <-->|"HTTP REST + SSE (127.0.0.1 + Bearer Token)"| Engine
    Settings <-->|"HTTP REST"| Engine
    UI <-->|"Tauri IPC"| IPC
    Parser <--> Files
    Agent <--> DB
    Studio --> Files
    Router <--> Vault
```

### 技术栈

| 层级 | 核心技术 |
|---|---|
| 桌面壳 | Tauri 2.0 (Rust + Windows WebView2) |
| 前端工作台 | React 19、TypeScript、Vite、Tailwind CSS、Radix UI / shadcn、Zustand、TanStack Query |
| 编辑与可视化画布 | CodeMirror 6（Markdown 与 `[[双链]]`）、PDF.js（`IntersectionObserver` 虚拟化 + 自适应宽度 + 页级脉冲高亮）、高保真 PPT 幻灯片视图、SVG 力导向 Graph View、容器自适应 Studio 四画布 |
| 后端引擎 | Python 3.11+ (3.13)、FastAPI、Uvicorn、Pydantic v2、PydanticAI、SSE |
| 解析、导出与存储 | PyMuPDF (`fitz`)、`python-docx`、`python-pptx`、SQLite (WAL + FTS5 trigram)、Windows `keyring` |

---

## 仓库目录结构

```text
.
├── README.md
├── .gitignore
├── docs/
│   └── screenshots/              # 应用实景界面预览图（大厅双模式 / 工作台 / Studio 画布 / 大模型设置）
└── src/
    ├── backend/                  # Python FastAPI 后端与 AI/文档/Studio 引擎
    │   ├── pyproject.toml        # 后端依赖声明
    │   ├── app/                  # api (+ graph) / agent (grounded + critic) / core / parsers (+ pptx_renderer)
    │   │                         # providers (+ /models/fetch·embeddings) / retrieval (+ tree_navigator·hybrid_search) / storage / studio (+ templates)
    │   ├── scripts/              # 可复用构建脚本（含 bundle_libreoffice.py 裁剪内置 PPTX 渲染运行时）
    │   └── tests/                # pytest 自动化测试套件 (83 tests)
    └── frontend/                 # React + TypeScript 前端与 Tauri 2.0 桌面壳
        ├── package.json
        ├── index.html            # 内联 B3 手写闪光开屏动画、防闪烁主题/字号档位脚本与自适应 Favicon
        ├── public/               # B3 钢笔花体矢量 Logo、13 家大模型官方产品 SVG 图标 (vendor-icons/) 与 5 款默认风景封皮 (covers/)
        ├── src/                  # HomeHub / Workbench (+ GraphView & StudioCanvas 四画布) / 3D 矢量文件徽章 / 三档缩放
        │                         # AppSettingsModal / ModelSettingsModal / API & SSE Client / Mock / Vitest (63 tests)
        └── src-tauri/            # Tauri 2.0 Rust 壳源码 (commands / watcher / 3 cargo tests) 与多尺寸 Windows 图标 (.png / .ico)
```

---

## 本地开发快速启动

开发阶段直接在源码模式下运行和调试（默认数据目录为项目根目录下的 `./local_workspace`，已在 `.gitignore` 中忽略）。

### 前置依赖
- **Python `>= 3.11`**（推荐使用 Conda 创建独立环境 `NAenv`）
- **Node.js `>= 20 LTS`** + **npm `>= 10`**
- **Rust (`rustup` / `cargo`)** + **Visual Studio C++ Build Tools**（运行 `npm run tauri dev` 原生桌面窗口或后续打包 `.exe` 时需要；纯浏览器 `npm run dev` 调试无需 Rust）

### 1. 后端启动（Conda `NAenv`）

```powershell
cd src/backend

# 首次创建并安装开发依赖
conda create -n NAenv python=3.13 -y
conda activate NAenv
python -m pip install --upgrade pip
python -m pip install -e ".[dev]"

# 运行后端全量自动化测试 (83 tests)
python -m pytest -v

# 可选：从本机 LibreOffice 裁剪生成内置无头 PPTX 渲染引擎（落地至 gitignored 的 vendor/libreoffice）
python scripts/bundle_libreoffice.py --source "<path-to-libreoffice>"

# 启动本地开发服务（支持热重载与 Swagger 调试）
$env:NOTEBOOK_DEV_MODE="1"
$env:NOTEBOOK_API_TOKEN="dev-local-token"
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 18765
```

启动后可访问 `http://127.0.0.1:18765/docs` 查看与调试全部 REST / SSE 接口。

### 2. 前端与桌面窗口启动

```powershell
cd src/frontend

# 首次安装局部依赖
npm install

# 方式 A：启动原生 Windows Tauri 2.0 桌面窗口（默认 .env.development 为 VITE_USE_MOCK=0，直连本地 18765 后端）
npm run tauri dev

# 方式 B：浏览器联调模式（打开 http://127.0.0.1:1420）
npm run dev

# 方式 C：无需后端与 API Key，临时 Mock 模式快速演示完整 UI 与四大 Studio 画布
$env:VITE_USE_MOCK="1"
npm run dev

# 一键运行类型检查、64 项 Vitest 单测与生产构建验收
npm run verify
```

---

## 安全与隐私说明

- **本地数据主权**：所有原始文档、Markdown 笔记、Studio 产物与对话记录均仅存于你本机工作区，无第三方云端托管。
- **密钥零明文落盘**：各大厂商 API Key 均通过 Python `keyring` 加密写入 **Windows 凭据管理器**（服务名 `NotebookAssistant.LLMProviders`），项目目录与接口响应中绝不出现明文密钥。
- **安全删除与路径防越界**：文件操作强制限制在当前 Notebook 目录边界内，删除默认移入 Windows 回收站。

---

## 路线图

- [x] **Phase 1（`v0.0.1` MVP）**：两级视图大厅与三栏工作台、PDF/Word/PPT/MD 解析、SQLite WAL + FTS5、Windows 凭据管理器托管多厂商 API Key、Zero-Loss 低幻觉流式溯源与 PDF `bbox` 跳页高亮、方案 B3 矢量徽标与 Apple 风格手写闪光开屏动画。
- [x] **Phase 2（`v0.0.2` ~ `v0.0.4`）**：
  - Tauri 2.0 Windows 桌面壳真机联调与目录监听闭环；
  - Studio 三件套与四大交互画布（两阶段深度报告 + `.docx`/中文表格 `.pdf` 导出、PPT 7 版式 × 3 主题实时预览微调与原生 `.pptx` 编译导出、概念卡/3D 翻转闪卡/对比矩阵、交互式 SVG 思维导图及一键转存 Notes）；
  - 扫描页按需多模态视觉兜底与 SHA-256 分批增量缓存、PageIndex 目录树多步检索、`rag-critic` 严苛核查审计与 Token 用量统计；
  - 动态拉取可用模型（`/models/fetch`）、DeepSeek / 小米 MiMo（双端点 + 双鉴权头）/ OpenAI 官方规范适配，以及独立「应用设置」与「大模型设置」渐进式向导重构；
  - `v0.0.4` Phase 2 全栈实时联调与 Tauri 桌面壳 5 条闭环验收完成（16 项跨端/UI/Rust 路径解析修复，后端 `55` + 前端 `36` + Rust `1` 自动化测试全通）。
- [x] **Phase 3A（`v0.0.5` · 深度知识库收官）**：
  - Obsidian 双向链接关系图谱（Graph View）：100% 离线可用交互式力导向画布、4 类节点与 3 类边聚合、一阶邻居高亮、点击直开文档及未建双链一键建档；
  - 自定义 `.pptx` 企业/学术母版导入与安全套用：Path Jail 校验与 `studio/templates/` 管理、导出时完整保留真实母版背景/页眉页脚/Logo；
  - 可选大厂 Embedding API 混合召回：纯标准库余弦相似度 + FTS5 RRF 混合重排与作用域物理隔离，向量全存本机 SQLite，未配置或离线/故障时 100% 无感回退本地 FTS5（后端 `61` + 前端 `39` + Rust `1` 自动化测试全通）。
- [x] **体验重构与视觉精修（`v0.0.6`）**：
  - Apple 极简 × 中国水墨双主题（宣纸素墨 / 松烟夜墨）与全局舒适宋体字阶、放大右键与下拉菜单、窄窗中栏 Fit-Width 自适应与侧栏智能收折；
  - Tauri 2.0 系统原生文件拖拽入栏、未配 API Key 统一朱砂告警拦截、Studio 弹窗留空与自由键盘输入页数、独立 `ChatComposer` 零卡顿输入并发送即时清空；
  - Windows 原生零打包高保真 PPT 预览（PowerPoint COM → WPS → LibreOffice → 优雅降级 + SHA-256 缓存 + 40 图提取灯箱）、页级聚合出处去重、卡片展卷入案与纯 GPU 合成层工作台直接收回入卡动效、实底统一右键菜单，以及 PDF `IntersectionObserver` 虚拟化内存优化（后端 `71` + 前端 `51` + Rust `1` 自动化测试全通）。
- [x] **全栈性能优化、3D 矢量图标、三档字号缩放与内置 PPTX 引擎（`v0.0.7`）**：
  - **全栈时空性能优化**：后端落地 `keyring` 进程内缓存、SQLite 线程级连接池与复合索引、两阶段 `math.sumprod` 向量加速（6.1× 提速）、PPTX 跨页配图 SHA-256 去重、`SelectiveGZipMiddleware`（跳过 SSE）与 `mode=units` 预览瘦身；前端落地 `requestAnimationFrame` 流式增量批合并、CodeMirror 实例免销毁复用、`mockAdapter` 生产按需动态分包、共享 `IntersectionObserver` 与 Rust Watcher 事件合并防抖；
  - **高保真 3D 矢量 SVG 文件徽章**：全新 `<FileTypeBadgeIcon />` 全面替换目录树、标签栏、预览顶栏、溯源芯片与全局搜索的文件图标；
  - **全局字号/图标抬升与三档缩放切换**：根字号由固定 `14px` 升级为三档 `rem` 体系（默认 **舒适大号 `16.5px`**，支持「应用设置」实时切换 **标准 `15px` / 舒适大号 `16.5px` / 特大号 `18px`** 并前后端持久化）；
  - **内置自包含裁剪 LibreOffice PPTX 引擎**：新增 `scripts/bundle_libreoffice.py` 精确裁剪非 Impress 组件（684 MB → 364 MB，缩减 46.8%），运行时独占内置引擎渲染 PPTX，不再依赖宿主机 PowerPoint / WPS / 系统 LibreOffice（后端 `78` + 前端 `58` + Rust `3` 自动化测试全通）。
- [x] **多云厂商全量适配、极简白底美学重构与对话交互全面升级（`v0.0.8`）**：
  - **AI 系统提示词体系升级 & 13 家云端大模型官方适配**：强化反机械复读与依规原创示例推演规范并同步更新 `rag-critic` 核查；全量适配国内 11 家主流大厂 + OpenAI + Google Gemini 并集成 13 份本地化官方产品 SVG Logo、多端点切换、Gemini 模型名清洗与流式参数自动容错；
  - **PPTX 上传即预渲染 & 工作台精简重构**：`.pptx` 导入索引期即调用内置引擎预渲染缓存，点击预览零等待；精简 PPT 预览顶栏与失败态，左栏三分区统一图标，工作台顶栏移除冗余项并将左右栏折叠按钮对称分置两侧；
  - **纯白像素猫头形象、时段问候与 AI 首句自动命名**：自绘纯 90° 8-bit 纯白像素猫头（常态眨眼 / 思考期佩戴蓝白像素学士帽 4 帧轮播 / 首页静态戴帽开心态），配合 15 句分时段暖心问候语、默认进入空白新对话（完整保留历史列表）、后端并行 AI 首句自动命名与兜底策略；
  - **对话与全局交互精修**：输入框内嵌实时模型切换器、无框大号模型名排版与美化后的「思考过程」折叠栏、流式生成智能滚轮防拉底 +「回到最新生成」悬浮胶囊；顶栏搜索改为就地直输 + 正下方实时下拉匹配；大模型/应用设置弹窗新增 `ResizeObserver` 动态高度平滑伸缩与内容渐入渐出；
  - **纯净白底视觉与现代精装书封首页**：全界面回归纯净白底并清除显式风格文案，放大居中 `Notebook Assistant` 欢迎横幅，并基于 `ui-ux-pro-max` 精修为与大厅柔波视觉高度统一的精装书封笔记本卡片（浅/深双主题实测验收，后端 `82` + 前端 `60` + Rust `3` 自动化测试全通）。
- [x] **全栈实机 Bug 体检与深色/窄屏交互全面加固（`v0.0.9`）**：
  - **后端并发与健壮性修复**：PPTX `/reindex` 绕过 409 视觉确认弹窗并即时重建缓存、先入库再预渲染、缓存清理加文档锁防竞态、后台任务强引用防 GC、流式中途删会话 SQLite FK 崩溃防护、推理模型/OpenAI o 系列会话自动命名与 `max_completion_tokens` 自动降级重试；
  - **工作台交互与叠层修复**：工作台顶栏提升 `z-30` 根治行内搜索下拉框被遮挡、跨本跳转清理聊天/Studio 残留与 `Ctrl+K` 可见性守卫、弹窗切 Tab 滚动复位、AskTab 流式锁与防误脱钩智能回底、清理全部失效 Tailwind v3 类并修复 Windows `<select>` 文字垂直基线；
  - **Studio 画布、响应式与深色对比度精修**：重构 `useContainerWidth` 混合回调 ref 彻底解决异步挂载后窄屏卡宽屏列数问题，修复深度报告同页多引用（如 `[2]`）变纯文本、PPT 窄屏顶部缩略条与封面标题防裁切、闪卡墙防竖折与滚动、导图自动缩放居中、PDF 首次引用直达与高对比深色徽标、TabBar 自动滚动露出激活标签及主页卡片 `color-mix()` 双主题 WCAG AA/AAA 对比度（浅/深双主题零报错复验，后端 `83` + 前端 `61` + Rust `3` 自动化测试全通）。
- [x] **无边框一体化顶栏、仿 Obsidian 引力图谱、风景封皮系统与 Studio 五入口重构（`v0.0.10`）**：
  - **仿 Obsidian 实时引力/斥力关系图谱**：全圆形节点与放大字号、实时向心引力 + 库仑斥力 + 防重叠碰撞物理引擎、拖拽松手保留手动定位且详情卡自动避让，根治拖拽与详情卡互斥 Bug；
  - **Tauri 2.0 `48px` 无边框一体化单层顶栏与纯图标精简**：移除原生 Windows 标题栏并落地精致圆角窗口三键（支持拖窗与双击最大化）；左上角 `NA` 图标支持平滑展开版本信息卡片；大厅与工作台顶栏统一互换并精简为纯图标 **`[⚙ 应用设置] → [🐱 AI设置] → [☾ 深浅切换]`**（含自绘单色黑白像素猫头图标）；
  - **云白苍青海蓝配色与「AI设置」全站统一**：主色调升级为云白 × 苍青海蓝（`#47728A`）与深海夜蓝双主题，全站「大模型设置」统一更名为「AI设置」并清理开发期演示/内部字样；
  - **「新建笔记本」重构与风景封皮体系**：移除前端挂载文件夹切换与旧封面色条机制，提供 5 款高明度默认水彩风景封皮（雾海晨岚 / 远山松雪 / 竹影清溪 / 微光云湖 / 暖晨花原）及本地图片自定义上传裁剪，全栈持久化 `cover_image`，卡片顶部叠加浅色柔雾护眼遮罩确保文字清晰不遮挡；
  - **Studio 独立五大产物入口**：移除「跨文档对比矩阵」，拆分为 `深度研读报告`、`演示文稿 PPT`、`概念知识卡`、`问答翻转闪卡`、`层级思维导图` 5 个直达引擎入口与专属配置弹窗（后端 `83` + 前端 `63` + Rust `3` 自动化测试全通）。
- [x] **Studio 全流程静默后台生成、双色矢量图标、导图重构与「概念翻卡 / AI 问答自测」深度升级（`v0.0.11`）**：
  - **静默后台流光生成与全站右上角通知**：全部 5 项 Studio 弹窗统一支持「侧重内容」与可展开「选择来源」清单，移除冗余小字与旧输入残留；生成全程后台静默运行（右栏苍青海蓝流光旋转边框卡防裁切，不再强切中栏），完成后右上角通知并点亮 `Studio 产物` Tab 与新产物高亮点，首次点击自动消亮；中栏标签页去除 `.json` 后缀并移除产物列表路径与左栏重复的 `Studio 产物` 分区；
  - **定制双色矢量 `<StudioKindIcon />` 统一 & 思维导图丝滑交互**：5 项 Studio 生成入口与产物列表图标 1:1 统一；思维导图支持直接滚轮缩放、空白左键自由拖拽、默认全收起及展开平滑位移动效；
  - **清晰分离「概念知识卡」与「AI 问答自测」**：概念知识卡改为中栏单卡居中无标签视图，底部放大进度条 + 左右切换箭头，采用双层解耦 60fps 丝滑拿起/翻转/放回物理动效；AI 问答自测支持 `1–20` 题与**单选题 / 多选题 / 填空题**自由勾选出题、单题居中左右翻题与题号进度点、提交即时自动批改判分及放大版「溯源解析」（后端 `83` + 前端 `64` + Rust `3` 自动化测试全通）。
- [ ] **Phase 3B（独立 Windows `.exe` 交付）**：后端冻结入口与用户可写默认工作区、Python Sidecar 守护封装（动态端口 / 随机 Token / Windows Job Object）与独立 Windows `.exe`（NSIS/MSI）安装包构建与装机验收。

---

## 开源致谢与灵感参考

本项目在架构设计中吸收了以下优秀开源项目的工程思路：  
[pydantic-ai](https://github.com/pydantic/pydantic-ai) · [PageIndex](https://github.com/VectifyAI/PageIndex) · [Kotaemon](https://github.com/Cinnamon/kotaemon) · [open-notebook](https://github.com/lfnovo/open-notebook) · [SurfSense](https://github.com/MODSetter/SurfSense) · [rag-critic](https://github.com/samjanjua6/rag-critic) · [PPTAgent](https://github.com/icip-cas/PPTAgent)
