# 项目更新日志与任务进度 (update.md)

## 2026-12-06
- **初始化文档**：首次在 `NotebookAssistant` 工作区初始化 `geminidoc/update.md` 与 `geminidoc/context_compress.md`。
- **完成任务**：
  1. 检索 GitHub 上关键词为 “UI/UX” 的热门前端 Agent Skills 项目并确认目标为 `nextlevelbuilder/ui-ux-pro-max-skill`。
  2. 通过官方 CLI `npx --yes ui-ux-pro-max-cli init --ai antigravity`（v2.15.0）将 `ui-ux-pro-max` 套件安装至项目根目录 `.agents/skills/` 下（包含 `ui-ux-pro-max`、`banner-design`、`brand`、`design`、`design-system`、`slides`、`ui-styling` 共 7 个项目级 Skill）。
  3. 核查 `.agents/skills/ui-ux-pro-max/SKILL.md` Frontmatter 符合 Antigravity 自动发现规范，并使用本地 Python 3.13.9 实测 `python .agents/skills/ui-ux-pro-max/scripts/search.py` 通过（随后已清理测试产生的 `__pycache__`）。
- **改动文件**：
  - 新增 `.agents/skills/`（含 `ui-ux-pro-max` 等 7 个 Skill 目录及离线数据/脚本）
  - 维护 `geminidoc/update.md` 与 `geminidoc/context_compress.md`
- **遗留待办**：重启/开启新会话后 Antigravity 将自动发现 `.agents/skills/` 中的项目级 Skills；在 Windows 环境下调用脚本需使用 `python`（而非指向 Microsoft Store 的 `python3`）。

## 2026-12-06（方案脑暴与契约化架构设计）
- **完成任务**：
  1. 完成产品与架构深度脑暴，锁定核心形态：**Tauri 2.0 + React/TS 独立桌面客户端壳 + 本地 Python 3.13 FastAPI Sidecar 引擎**，呈现 **Level 1 Notebook 大厅 + Level 2 单本 IDE 式三栏工作台** 的统一整体体验。
  2. 调研并融合 GitHub 成熟开源项目架构思路（`pydantic/pydantic-ai`、`VectifyAI/PageIndex`、`Cinnamon/kotaemon`、`lfnovo/open-notebook`、`MODSetter/SurfSense`、`samjanjua6/rag-critic`、`icip-cas/PPTAgent`、`hugohe3/ppt-master`、`microsoft/markitdown`），确立极低幻觉三层护栏（全量原文直注 + 目录树/FTS5 混合检索 + 引用校验与可选 Critic 核查）及 Studio 产物三件套（深度报告 / 原生 `.pptx` / 知识卡片与导图）。
  3. 输出面向**前后端双对话并行开发**的 5 份契约化设计文档至 `Design/`，明确了 REST/SSE/Tauri IPC 全量接口契约、Local-First 目录与 SQLite 完整 DDL、Windows Credential Manager 密钥托管规范，以及“Phase 1~2 先 `src/` VSCode 源码调试，Phase 3 功能完整后再打包独立 `.exe`”的工程策略。
  4. 在项目根目录创建 `.gitignore` 并初始化根目录 Git 仓库完成首次提交。
- **改动文件**：
  - 新增 `Design/00-MASTER-DESIGN.md`（总架构设计、并行开发协作指南与三阶段路线图）
  - 新增 `Design/01-API-CONTRACT.md`（前后端通信握手、统一错误码、REST/SSE/IPC 完整契约）
  - 新增 `Design/02-DATA-STORAGE-SPEC.md`（全局/单本目录树、JSON Schema、SQLite 完整 DDL 与密钥/原子写入规范）
  - 新增 `Design/03-AGENT-AND-STUDIO-DESIGN.md`（Python 后端、解析/视觉兜底、低幻觉 Agent 与 Studio 详设）
  - 新增 `Design/04-FRONTEND-AND-TAURI-DESIGN.md`（前端工作台、PDF 高亮联动、Mock 联调与最终打包蓝图）
  - 新增 `.gitignore` 并初始化根目录 Git 仓库
  - 更新 `geminidoc/update.md` 与 `geminidoc/context_compress.md`
- **遗留待办**：
  - 开启**后端开发对话**（独占 `src/backend/`，初始化时创建 `src/backend/.venv`）与**前端开发对话**（独占 `src/frontend/`）同步实施 Phase 1 MVP。
  - 待需要运行 `npm run tauri dev` 桌面窗口及 Phase 3 打包前，在本机补装 Rust (`rustup`) 与 Visual Studio C++ Build Tools。
  - 待 Phase 1 & Phase 2 功能在 VSCode 中完整调试验收后，再执行 Phase 3 独立 `.exe` 打包。

## 2026-12-06（设计文档 v1.1：环境依赖、虚拟环境与相对路径规范修订）
- **完成任务**：
  1. 全面审计 `Design/*.md` 与本机工具链现状（`python 3.13.9`、`node v24.15.0`、`npm 11.12.1` 已就绪；`rustc`/`cargo` 待桌面壳阶段按需安装）。
  2. 在 `Design/00`、`03`、`04` 中补齐完整系统级环境依赖清单与后端独立虚拟环境隔离规范（`src/backend/.venv` + 相对路径 `.\.venv\Scripts\python.exe`）。
  3. 清除全部 5 份设计文档中的工程与解释器硬编码绝对路径，统一改为相对路径（`./`、`src/backend/`、`src/frontend/`、`./local_workspace`），并提交至根目录 Git。
- **改动文件**：
  - 更新 `Design/00-MASTER-DESIGN.md`、`Design/01-API-CONTRACT.md`、`Design/02-DATA-STORAGE-SPEC.md`、`Design/03-AGENT-AND-STUDIO-DESIGN.md`、`Design/04-FRONTEND-AND-TAURI-DESIGN.md`
  - 同步更新 `geminidoc/update.md` 与 `geminidoc/context_compress.md`

## 2026-12-06（Phase 1 MVP 后端引擎完成：`src/backend/`）
- **完成任务**：
  1. 初始化 `src/backend/pyproject.toml` 并创建隔离虚拟环境 `src/backend/.venv/`（Python 3.13.9），全部依赖安装与测试均通过相对路径 `.\.venv\Scripts\python.exe` 执行，未触碰 `src/frontend/` 与全局环境。
  2. 实现核心底座与 Local-First 存储引擎：`app/config.py`（相对推导 `./local_workspace` + `NOTEBOOK_WORKSPACE_ROOT` 覆盖）、`app/core/`（统一信封与 17 个标准错误码、Path Jail 路径穿越防护、Windows `keyring` 凭据管理器脱敏托管、Token 计数与成本估算）、`app/storage/`（`fsync + os.replace` 原子写入、`send2trash` 安全删除、`.app/registry.json` & `settings.json`、1:1 对齐 11 张表 DDL 的 SQLite WAL + FTS5 trigram 引擎、异步 Job 与单本 SSE 事件总线）。
  3. 实现多格式电子版文档解析与异步索引管线：`app/parsers/`（`pymupdf` PDF 文本块/归一化 `bbox`/TOC/扫描页检测、`python-docx` 标题与 Markdown 表格、`python-pptx` 正文/表格/演讲者备注/图示页检测、Markdown Frontmatter/行号分节/`[[双链]]` 提取、加密文档与老旧 `.doc`/`.ppt` 拦截）。
  4. 实现多厂商 LLM 路由网关与极低幻觉流式 Agent：`app/providers/`（DeepSeek / 小米 MiMo / OpenAI / 自定义 OpenAI-Compatible 四槽位网关、`tenacity` 指数退避重试、DeepSeek `reasoning_content` 拆分）、`app/retrieval/`（Zero-Loss 与 FTS5 scoped 检索、短锚点上下文打包）、`app/agent/`（流式锚点缓冲重写校验器：100% 剔除伪造锚点并即时重排 `[1][2]` 映射完整 `bbox`；PydanticAI 4 个严格作用域隔离只读工具；无依据显式拒答）。
  5. 实现全部 Phase 1 REST & SSE 路由（`health`、`settings`、`notebooks` + `/search/global`、`tree` + 导入/上传/预览/Range 原文流/笔记 CRUD/双链反链、`chat` 会话/流式溯源对话/一键存为笔记、`jobs` & `events` SSE）。
- **验收结果**：
  - `.\.venv\Scripts\python.exe -m pytest -v`：**31 passed, 0 failed, 0 warnings**（覆盖路径安全、原子写入、SQLite WAL 并发与 FTS5 同步、四格式解析、伪造引用剔除与作用域隔离、全链路 API 契约与 `Range` 流）。
  - `.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 18765` 启动实测通过，`/api/v1/health`、`/docs`、`/api/v1/settings` 均返回 `200 OK`（默认工作区 `./local_workspace`），验证后已清理测试进程。
- **改动文件**：
  - 新增 `src/backend/pyproject.toml`
  - 新增 `src/backend/app/` 全量模块（`main.py`, `config.py`, `core/*`, `storage/*`, `parsers/*`, `retrieval/*`, `providers/*`, `agent/*`, `api/*`）
  - 新增 `src/backend/tests/` 自动化测试套件（`conftest.py`, `test_security_and_storage.py`, `test_parsers.py`, `test_grounding_and_citations.py`, `test_api_contract.py`）
- **遗留待办**：
  - 待前端 Phase 1 就绪后开展前后端实时联调（`VITE_USE_MOCK=0` + `http://127.0.0.1:18765`）。
  - Phase 2 后端扩展：Studio 三件套（`/studio/*` 深度报告 / `DeckSchema -> python-pptx` / 卡片与导图）、多模态视觉 API 兜底转写（`vision_fallback.py`）、PageIndex 多步工具链与 `rag-critic` 严苛核查节点。

## 2026-12-06（Phase 1 MVP 前端工作台与 Tauri 2.0 桌面壳骨架完成：`src/frontend/`）
- **完成任务**：
  1. 严格遵循目录边界（仅在 `src/frontend/` 开发与测试，零触碰 `src/backend/`，未切换分支）和相对路径规范（Vite `@/` -> `./src`），通过 `npm` 局部安装依赖至 `src/frontend/node_modules/` 并生成 `package-lock.json`。
  2. 基于 `ui-ux-pro-max` 检索生成 **Minimalism & Swiss Style × 学术纸张工作台** 三层语义化设计系统（`src/styles/tokens.css`），内置浅色纸张 / 深色护眼双主题、CodeMirror 语法高亮 Token、`zero_loss`/`tree_hybrid` 低幻觉语义色与 PDF `bbox` 脉冲高亮层，封装 Radix/shadcn 无障碍原语组件。
  3. 1:1 对齐 `Design/01-API-CONTRACT.md` 实现 API 层：`src/api/types.ts`、`client.ts`（Bearer 鉴权 + 统一信封解包 + 17 类错误码）、`sse.ts`（`fetch` + `POST` + `ReadableStream` + `AbortController`）、`tauriBridge.ts`（自动检测 `__TAURI_INTERNALS__`，纯浏览器 `npm run dev` 下自动降级 `<input type="file">` 走 `/sources/upload`）、5 个端点模块及内置合法多页样例 PDF Blob 生成器的完整 `mockAdapter.ts`（`VITE_USE_MOCK=1` 独立验收，切 `0` 即连 `http://127.0.0.1:18765`）。
  4. 实现两级统一视图与全局能力：
     - **Level 1 Notebook 大厅（`HomeHub`）**：顶栏、跨本 `Ctrl+K` 搜索入口、置顶/常规卡片网格、标签与归档筛选、右键菜单、新建托管/挂载本地目录弹窗与安全删除确认。
     - **Level 2 单本三栏工作台（`Workbench`）**：可拖拽及快捷键（`Ctrl+B`/`Ctrl+J`）折叠三栏；左栏 `ProjectTree`（Sources/Notes/Studio 三分组、Source Scope Checkbox 联动 Token 预算与模式徽标、拖拽/点击导入、右键 CRUD、`VisionConfirmDialog`）；中栏多标签与分屏画布（CodeMirror 6 `MarkdownEditor` 含 `[[双链]]` 自动补全 + 反向链接 + `Ctrl+S` 外部冲突横幅、`PdfCitationViewer` 含 Bearer 鉴权与归一化 `bbox` 脉冲定位框、`OfficePreviewer` Word/PPT 锚点高亮）；右栏 `AskTab`（作用域模式条、严苛核查开关、多会话、流式思考链、内联 `[1]` 气泡与 `CitationPopover` 联动跳页高亮、严格拒答样式、中止生成、一键存为笔记）与 `StudioTab` Phase 1 骨架；全局 `SettingsModal`（API Key 仅写不回显/脱敏展示/连通测试、四槽位路由、低幻觉阈值、主题与工作区路径）。
  5. 预置 `src/frontend/src-tauri/` Tauri 2.0 Rust 桌面壳源码骨架（`Cargo.toml`、`tauri.conf.json`、`commands.rs` 全部 7 个 IPC 命令、`watcher.rs`、`sidecar.rs` 占位；不依赖当前未安装的 Rust，不打包 `.exe`）。
- **验收结果**：
  - `npm run typecheck`（`tsc -b --noEmit`）：**0 errors**。
  - `npm test`（`vitest run`）：**2 files / 8 tests passed**（覆盖 SSE 分片解析、HTTP 信封与鉴权、Tauri 浏览器降级、样例 PDF 生成、Mock 作用域/引用/拒答流、CodeMirror 6 首帧分屏挂载）。
  - `npm run build`（`tsc -b && vite build`）：**0 errors**，PDF.js Worker 离线打包至 `dist/assets/`。
  - 浏览器端对端实测（`http://127.0.0.1:1420`，`1440x900`，`0 console errors`）：核验并修复了 CodeMirror 6 分屏首帧挂载、深色语法对比度、PDF 工具栏窄屏溢出及引用徽章孤立标点换行 4 项细节，复测全通过并保留浅/深双主题实测截图，已关闭临时开发服务器并清理测试缓存。
- **改动文件**：
  - 新增 `src/frontend/` 完整前端工程、Vitest 测试套件及 `src-tauri/` 源码骨架
  - 同步更新 `geminidoc/update.md` 与 `geminidoc/context_compress.md`
- **遗留待办**：
  - 将 `src/frontend/.env.development` 切为 `VITE_USE_MOCK=0` 并同时启动 `src/backend`（`127.0.0.1:18765`）与 `src/frontend`（`npm run dev`），开展 Phase 1 前后端实时联调验收。
  - 后续按需安装 Rust + MSVC 工具链后直接运行 `npm run tauri dev` 验证原生桌面窗口；Phase 2 实现 Studio 深度报告/PPT 实时预览微调/卡片导图画布。

## 2026-12-06（后端切换至 Conda 环境 `NAenv` 与前端 `NA` 简约 Logo 方案设计）
- **完成任务**：
  1. 按用户要求创建独立 Conda 虚拟环境 **`NAenv`**（Python `3.13.18`），完成 `src/backend` 全量依赖安装并实测 `conda run -n NAenv python -m pytest -v`：**31 passed, 0 failed（4.01s）**；已移除原 `src/backend/.venv/` 旧虚拟环境，并同步更新 `Design/00` 与 `Design/03` 的环境说明。
  2. 结合 `.agents/skills/design` 与前端 `tokens.css`（Minimalism & Swiss Style 学术纸张/深色护眼主题），以 `NA` 为核心设计 3 套简约矢量 SVG Logo 方案（折页几何标、瑞士双色字标、精装书脊徽标）并渲染双主题/多尺寸预览图供用户选型（暂未改动 `src/frontend/` 源码，待用户选定方案后再接入）。
  3. 整理 Windows 下 Rust + MSVC 构建工具安装指引。
- **改动文件**：
  - 清理旧目录 `src/backend/.venv/`，启用 Conda 环境 `NAenv`
  - 更新 `Design/00-MASTER-DESIGN.md`、`Design/03-AGENT-AND-STUDIO-DESIGN.md`
  - 同步更新 `geminidoc/update.md` 与 `geminidoc/context_compress.md`

## 2026-12-06（方案 B 艺术体 Logo 升级设计与 Rust 工具链安装验收）
- **完成任务**：
  1. 保留方案 B（浅纸白/深石板 + 墨色 `N` / 钴蓝渐变 `A`）基因，将字标升级为全曲线转曲（零系统字体依赖）的 3 款艺术体纯矢量 SVG 变体（`B1` 典雅斜衬线、`B2` 端庄书院衬线、`B3` 钢笔花体书艺，均含浅/深双主题）并渲染 2x 高清多尺寸预览图供选型（暂未改写 `src/frontend/` 源码）。
  2. 核查本机已安装 Visual Studio Community 2026（含 MSVC x64 C++ 工具链），通过 `rustup`（中科大镜像）完成 Rust 稳定版工具链安装并实测端到端编译链接：`rustc 1.100.1`、`cargo 1.100.1`、`stable-x86_64-pc-windows-msvc`、`RUST_MSVC_LINK_OK`，临时安装与编译测试文件均已清理。
- **改动文件**：
  - 同步更新 `geminidoc/update.md` 与 `geminidoc/context_compress.md`（Logo 矢量预览资产存放于对话 Artifact 目录待用户拍板后接入前端）

## 2026-12-06（方案 B3 钢笔花体 Logo 正式接入前端与 Tauri 桌面图标）
- **完成任务**：
  1. 根据用户选定的 **方案 B3（钢笔花体书艺标）**，新增浅/深自适应 SVG 图标资产 `src/frontend/public/favicon.svg`、`logo-na-light.svg`、`logo-na-dark.svg` 与可复用主题响应组件 `src/frontend/src/components/BrandLogo.tsx`。
  2. 将 `<BrandLogo />` 接入 `HomeHeader.tsx`，在 `index.html` 挂载 `/favicon.svg`。
  3. 使用 Chromium 无头透明渲染 + Pillow 生成带真实钴蓝渐变的 Tauri 桌面多尺寸图标资产（`32x32.png`、`128x128.png`、`128x128@2x.png`、`icon.png` 及内嵌 7 档分辨率的 `icon.ico`），并在 `src-tauri/tauri.conf.json` 完成图标路径配置。
- **验收结果**：
  - `npm run typecheck`：**0 errors**
  - `npm test`（Vitest）：**2 files / 8 tests passed**
  - `npm run build`（`tsc -b && vite build`）：**0 errors**
  - 视觉复检：`icon.png` 钴蓝渐变与透明圆角及真实 `HomeHub` 顶栏渲染截图均自检通过，临时预览服务器与脚本已清理。
- **改动文件**：
  - 新增 `src/frontend/public/{favicon.svg,logo-na-light.svg,logo-na-dark.svg}`
  - 新增 `src/frontend/src/components/BrandLogo.tsx`
  - 新增 `src/frontend/src-tauri/icons/{32x32.png,128x128.png,128x128@2x.png,icon.png,icon.ico}`
  - 更新 `src/frontend/index.html`、`src/frontend/src/views/HomeHub/HomeHeader.tsx`、`src/frontend/src-tauri/tauri.conf.json`
  - 同步更新 `geminidoc/update.md` 与 `geminidoc/context_compress.md`

## 2026-12-06（Apple 风格 LOGO 手写 + 不间断闪光开屏动画与并行预加载）
- **完成任务**：
  1. 将方案 B3 钢笔花体 `NA` 原生矢量字形直接内联至 `src/frontend/index.html`，首帧零 JS 依赖即自动播放 Apple 风格开屏动画，并根据 `localStorage('na_theme')` / 系统偏好同步浅色纸张（`#F8FAFC`）与深色护眼（`#12151C`）背景，杜绝启动白屏闪烁。
  2. 实现三段式动画编排：
     - **手写笔迹阶段**：通过 SVG `<mask>` 逐笔绘制艺术体 `N`（左竖 → 顶花体与对角 → 右竖带钩）与 `A`（左升笔 → 右下粗笔带尾 → 横杠），随后绘出底部蓝色笔锋弧线、圆角图标底座与淡入小字 `NotebookAssistant`。
     - **不间断闪光待命阶段**：采用字形 `clipPath` 叠加斜向高光扫过 `N`/`A` 与小字（2.4s 周期循环）及柔和呼吸光晕，持续衔接真实资源加载；实测发现圆角外框 `pathLength="1"` 存在左上角微小缺口并立即以 `stroke-dasharray: 1.06 2` 修复闭合。
     - **就绪退场与交互护栏**：新增 `src/frontend/src/splash.ts` 与 `App.tsx` 并行预加载管线（后端握手 + 大厅列表预取 + `Workbench` 懒加载拆包），主包由 `1,718 kB` 降至 `544 kB`；加载就绪且播完手写与首轮闪光（`MIN_MS=3000ms`）后放大虚化退场、主界面轻柔放大淡入；支持就绪后点击/按键跳过、加载超 6s 轻提示、15s 兜底退场、`prefers-reduced-motion` 无障碍降级及 `?nosplash` / `?splashhold` 调试参数。
- **验收结果**：
  - `npm run typecheck`（`tsc -b --noEmit`）：**0 errors**。
  - `npm test`（`vitest run`）：**3 files / 15 tests passed**（含新增 `src/test/splash.test.ts` 7 项开屏控制器与 HTML 契约单测）。
  - `npm run build`（`tsc -b && vite build`）：**0 errors**，`Workbench` 成功拆分为独立异步 chunk。
  - 浏览器端对端实测（`http://127.0.0.1:1420`，`1440x900`，`0 console errors`）：确认浅/深双主题字形手写完整、圆角描边首尾闭合无缺口、斜向闪光循环扫过 `N`/`A` 与 `NotebookAssistant`、约 4.2s 平滑过渡至大厅主界面；已关闭临时开发服务器。
- **改动文件**：
  - 更新 `src/frontend/index.html`、`src/frontend/src/App.tsx`、`src/frontend/src/vite-env.d.ts`
  - 新增 `src/frontend/src/splash.ts`、`src/frontend/src/test/splash.test.ts`
  - 同步更新 `geminidoc/update.md` 与 `geminidoc/context_compress.md`

## 2026-12-06（v0.0.1 里程碑全量验收与 Git 版本发布）
- **完成任务**：
  1. 盘点工作区与用户手动新增内容，确认将 `testdata/`（26 份共 131.95 MB 真实测试课件）加入根目录 `.gitignore` 排除入库，保持 Git 仓库轻量整洁。
  2. 执行全栈实测验收：
     - 后端（Conda `NAenv`, Python 3.13.18）：`pytest` **31/31 passed**；真实 `testdata/` 解析冒烟通过（`1-Introduction.pdf` 79 页 / 589 单元 / 自动检测 7 页扫描页；`第1章_物联网概述.pptx` 27 页 / 3,455 tokens）；`uvicorn` 实时启动 `/api/v1/health` 返回 `200 OK`（工作区 `./local_workspace`）。
     - 前端：`npm run typecheck` **0 errors**、`vitest` **3 files / 15 tests passed**、`vite build` **0 errors**。
  3. 提交 Phase 1 MVP 全量源码、方案 B3 Logo/桌面图标、Apple 风格开屏动画与设计/进度文档至根目录 Git `main` 分支，并打上版本标签 **`v0.0.1`**。
- **改动文件**：
  - 更新 `.gitignore`（新增 `testdata/` 忽略规则）
  - 同步更新 `geminidoc/update.md` 与 `geminidoc/context_compress.md`
  - 提交至根目录 Git 并创建标签 `v0.0.1`
