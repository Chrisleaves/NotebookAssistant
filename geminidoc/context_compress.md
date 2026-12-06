# 上下文压缩摘要与决策记录 (context_compress.md)

## 项目概览
- **工作区**：项目根目录（`./`，根目录已初始化 Git）
- **当前阶段**：完整方案与前后端契约设计（v1.1）已定稿并落盘至 `Design/`，已明确环境依赖、虚拟环境隔离与相对路径铁律，尚未开始 `src/` 业务编码。
- **产品定位**：面向 Windows 的本地优先知识工程桌面软件，融合 **NotebookLM（低幻觉溯源研读 + Studio 产物）** 与 **Obsidian（工程化本地目录树 + Markdown 双链）**，使用多厂商自有 API Key（DeepSeek / 小米 MiMo / ChatGPT 等）。

## 关键架构与技术决策
1. **总体架构**：**Tauri 2.0 (Rust + WebView2) + React 19/TypeScript 前端 + 本地 Python 3.13 FastAPI Sidecar 引擎**。
2. **两级统一视图**：Level 1 为 Notebook 大厅（卡片网格管理全部笔记本），点击进入 Level 2 单本 IDE 式三栏工作台（左工程树+来源勾选 / 中 Markdown 编辑器与 PDF·Office·Studio 画布 / 右低幻觉 Ask 与 Studio 面板）。
3. **数据与安全**：全局 `WorkspaceRoot` 管理 `.app/` 与 `notebooks/<id>/{sources,notes,studio,.notebook/index.sqlite}`；SQLite 采用 WAL + FTS5 trigram；所有 API Key 由 Python `keyring` 统一托管至 **Windows Credential Manager**，磁盘零明文。
4. **文档解析与低幻觉 Agent**：电子版优先（`PyMuPDF` 提取归一化 `bbox` + `python-docx` + `python-pptx` + MD），扫描页/图表页按需转图走多模态视觉 API 并按 SHA-256 缓存；基于 `pydantic-ai` 实现三层低幻觉机制（全量直注 Zero-Loss ↔ PageIndex 思路目录树+FTS5 检索 → 引用 ID 校验器 → 可选 `rag-critic` 严苛核查）。
5. **Studio 产物**：两阶段深度报告（`.md` / `.docx`）、强类型 `DeckSchema` JSON → 前端 HTML 实时预览微调 → `python-pptx` 原生导出 `.pptx`、知识卡片/闪卡/思维导图（均带原文档出处链接，可一键沉淀为笔记）。
6. **开发与打包策略**：Phase 1 & Phase 2 全程先在 `src/backend/` 与 `src/frontend/` 源码态下通过 VSCode 调试运行（开发期固定 `127.0.0.1:18765` + `VITE_USE_MOCK` 支撑并行开发），**完整功能验收后再于 Phase 3 打包独立 `.exe`**。
7. **环境依赖、虚拟环境与相对路径规范**：
   - 本机已就绪 `python` (3.13.9) 与 `node` (v24.15.0) / `npm` (11.12.1)；`rustc`/`cargo` 当前未安装（纯 `npm run dev` 前端开发与联调可暂不依赖 Rust，启动 `npm run tauri dev` 桌面窗口前再安装）。
   - 后端依赖严格隔离在相对路径 `src/backend/.venv/`（通过 `python -m venv .venv` 创建，统一用 `.\.venv\Scripts\python.exe` 运行），不污染全局环境；Windows 下注意用 `python` 而非指向 Microsoft Store 的 `python3`。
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
