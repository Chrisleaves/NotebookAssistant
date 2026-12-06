# 上下文压缩摘要与决策记录 (context_compress.md)

## 项目概览
- **工作区**：项目根目录（`./`，根目录已初始化 Git）
- **当前阶段**：**`v0.0.1` 里程碑已全量验收并打标签提交至根目录 Git (`main`)**。Phase 1 MVP 后端引擎（`src/backend/`，Conda `NAenv` 31 项 `pytest` + 真实 `testdata/` PDF/PPTX 冒烟 + `uvicorn` 实测全通）与前端工作台及 Tauri 2.0 壳骨架（`src/frontend/`，已接入方案 B3 钢笔花体 `NA` Logo、多尺寸桌面图标与 Apple 风格 LOGO 手写+持续闪光开屏动画及并行预加载，15 项 `vitest` + `tsc -b` + `vite build` 全通）均已完成；`testdata/`（131.95 MB 真实课件）已列入 `.gitignore` 仅留作本地测试资料；本机 Rust `1.100.1` + MSVC 已就绪。
- **产品定位**：面向 Windows 的本地优先知识工程桌面软件，融合 **NotebookLM（低幻觉溯源研读 + Studio 产物）** 与 **Obsidian（工程化本地目录树 + Markdown 双链）**，使用多厂商自有 API Key（DeepSeek / 小米 MiMo / ChatGPT 等）。

## 关键架构与技术决策
1. **总体架构**：**Tauri 2.0 (Rust + WebView2) + React 19/TypeScript 前端 + 本地 Python 3.13 FastAPI Sidecar 引擎**。
2. **两级统一视图**：Level 1 为 Notebook 大厅（卡片网格管理全部笔记本），点击进入 Level 2 单本 IDE 式三栏工作台（左工程树+来源勾选 / 中 Markdown 编辑器与 PDF·Office·Studio 画布 / 右低幻觉 Ask 与 Studio 面板）。
3. **数据与安全**：全局 `WorkspaceRoot` 管理 `.app/` 与 `notebooks/<id>/{sources,notes,studio,.notebook/index.sqlite}`；SQLite 采用 WAL + FTS5 trigram；所有 API Key 由 Python `keyring` 统一托管至 **Windows Credential Manager**，磁盘零明文。
4. **文档解析与低幻觉 Agent**：电子版优先（`PyMuPDF` 提取归一化 `bbox` + `python-docx` + `python-pptx` + MD），扫描页/图表页按需转图走多模态视觉 API 并按 SHA-256 缓存；基于 `pydantic-ai` 实现三层低幻觉机制（全量直注 Zero-Loss ↔ PageIndex 思路目录树+FTS5 检索 → 引用 ID 校验器 → 可选 `rag-critic` 严苛核查）。
5. **Studio 产物**：两阶段深度报告（`.md` / `.docx`）、强类型 `DeckSchema` JSON → 前端 HTML 实时预览微调 → `python-pptx` 原生导出 `.pptx`、知识卡片/闪卡/思维导图（均带原文档出处链接，可一键沉淀为笔记）。
6. **开发与打包策略**：Phase 1 & Phase 2 全程先在 `src/backend/` 与 `src/frontend/` 源码态下通过 VSCode 调试运行（开发期固定 `127.0.0.1:18765` + `VITE_USE_MOCK` 支撑并行开发），**完整功能验收后再于 Phase 3 打包独立 `.exe`**。
7. **环境依赖、虚拟环境与相对路径规范**：
   - 本机已就绪全套工具链：`python` (Conda `NAenv` `3.13.18`)、`node` (`v24.15.0`) / `npm` (`11.12.1`)、`rustc` / `cargo` (`1.100.1`, `stable-x86_64-pc-windows-msvc`) 与 Visual Studio Community 2026 MSVC 构建工具（已完成端到端编译链接实测，具备直接运行 `npm run tauri dev` 条件）。
   - 后端依赖严格隔离在独立 Conda 环境 **`NAenv`**（Python `3.13.18`，31 项 `pytest` 已实测全通；原 `src/backend/.venv/` 已清理），通过 `conda activate NAenv` 或 `conda run -n NAenv python ...` 调用，不污染全局环境，且零绝对路径硬编码。
   - 源码与配置严禁硬编码绝对路径，开发默认测试工作区使用相对路径 `./local_workspace`；前端 UI 技能包位于 `.agents/skills/ui-ux-pro-max`。

## 核心设计契约文件（单一事实源）
- `Design/00-MASTER-DESIGN.md`：总纲、目录规范、双对话并行协作指南与三阶段路线图
- `Design/01-API-CONTRACT.md`：前后端 REST / SSE / Tauri IPC 全量接口契约与错误码
- `Design/02-DATA-STORAGE-SPEC.md`：目录树、JSON Schema、SQLite 完整 DDL 与密钥/原子写入规范
- `Design/03-AGENT-AND-STUDIO-DESIGN.md`：后端 `src/backend/` 架构、解析、低幻觉 Agent 与 Studio 详设
- `Design/04-FRONTEND-AND-TAURI-DESIGN.md`：前端 `src/frontend/` 与 Tauri 2.0 架构、高亮联动与打包蓝图

## 后续并行开发分工
- **后端对话**：独占 `src/backend/`（建议分支 `feat/backend`），必读 `Design/00, 01, 02, 03`。
- **前端对话**：独占 `src/frontend/`（建议分支 `feat/frontend`），必读 `Design/00, 01, 02, 04` 及 `.agents/skills/ui-ux-pro-max/SKILL.md`。
