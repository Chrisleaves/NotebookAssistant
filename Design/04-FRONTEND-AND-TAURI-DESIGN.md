# 前端工作台与 Tauri 2.0 桌面壳详细设计

> **版本**：v1.1  
> **受众**：负责实现 `src/frontend/` 的**前端开发对话**。  
> **必须前置阅读**：`Design/00-MASTER-DESIGN.md`、`Design/01-API-CONTRACT.md`、`Design/02-DATA-STORAGE-SPEC.md`，并在着手编写 UI 样式前调用项目级技能 `.agents/skills/ui-ux-pro-max/SKILL.md`（Windows 环境使用 `python .agents/skills/ui-ux-pro-max/scripts/search.py ...`）。  
> **目录边界**：前端开发对话严格仅在相对路径 `src/frontend/` 下编写代码与测试，严禁硬编码任何本机绝对路径。

---

## 1. 环境依赖、技术栈与项目目录 (`src/frontend/`)

### 1.1 系统前置依赖与隔离方式
- **Node.js & npm**：`Node.js >= 20 LTS`、`npm >= 10`（所有依赖局部安装于 `src/frontend/node_modules/` 并通过 `package-lock.json` 锁定版本，不安装全局污染包）。
- **Tauri 2.0 桌面构建依赖**：`Rust (rustup / cargo)` + `Windows Visual Studio C++ Build Tools` + `WebView2 Runtime`（Win10/11 默认自带）。
  - **重要说明**：在仅运行 `npm run dev` 开发前端界面、Mock 调试或通过浏览器与本地后端联调时，**不需要预先安装 Rust**；待需要运行 `npm run tauri dev` 弹出独立桌面窗口或进入 Phase 3 打包 `.exe` 时再安装 Rust 工具链即可。
- **相对路径原则**：模块导入统一使用相对路径或 Vite 别名 `@/`（指向 `./src`），配置文件禁止写入任何本机盘符绝对路径。

### 1.2 核心技术栈
- **桌面壳**：Tauri 2.0 (`@tauri-apps/api`, `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-shell`)
- **UI 框架**：React 19 + TypeScript (strict) + Vite + Tailwind CSS + shadcn/ui (Radix UI) + `lucide-react`
- **状态管理**：`zustand`（轻量模块化 Store，适合三栏高频联动）+ `@tanstack/react-query`（服务端状态缓存与自动刷新）
- **Markdown 编辑器**：`CodeMirror 6`（或 `TipTap`）支持实时预览、`[[双链]]` 自动补全与大纲定位
- **PDF 渲染与高亮**：`pdfjs-dist`（Canvas 渲染 + 叠加高亮 Overlay Layer 实现精准 `bbox` 定位）
- **流式与导图**：自定义 `fetch` SSE 流式客户端 + `markmap` / `mermaid`（思维导图与图表渲染）

### 目录结构
```text
src/frontend/
├── package.json
├── vite.config.ts
├── tailwind.config.ts
├── src/
│   ├── main.tsx
│   ├── App.tsx                       # 两级视图路由 (HomeHub <-> NotebookWorkbench) + 全局弹窗
│   ├── styles/
│   │   └── tokens.css                # 由 ui-ux-pro-max / design-system 生成的三层语义化 Design Token
│   ├── api/
│   │   ├── client.ts                 # 统一 HTTP 客户端：注入 Bearer Token、解包 ok/error 信封
│   │   ├── sse.ts                    # 基于 fetch + ReadableStream + AbortController 的标准 SSE 解析器
│   │   ├── tauriBridge.ts            # Tauri IPC 封装（在纯浏览器 npm run dev 模式下自动优雅降级）
│   │   ├── mockAdapter.ts            # VITE_USE_MOCK=1 完整 Mock 响应，供前端脱离后端独立开发
│   │   ├── types.ts                  # 严格 1:1 对应 01-API-CONTRACT.md 的全部 TS 接口类型
│   │   └── endpoints/                # settings.ts / notebooks.ts / tree.ts / chat.ts / studio.ts
│   ├── stores/
│   │   ├── useAppStore.ts            # 后端连接态、主题、当前选中 notebookId、全局设置弹窗状态
│   │   ├── useWorkbenchStore.ts      # 三栏宽度/折叠、中栏多 Tab、当前激活高亮引用 targetCitation
│   │   ├── useScopeStore.ts          # 勾选来源 sourceIds、Token 估算与模式徽标状态
│   │   └── useChatStore.ts           # 流式消息态、思考链折叠、停止生成 AbortController
│   ├── views/
│   │   ├── HomeHub/                  # Level 1：Notebook 大厅
│   │   │   ├── HomeHeader.tsx        # 品牌栏、跨本全局搜索框、API 设置按钮
│   │   │   ├── NotebookGrid.tsx      # 卡片网格（置顶区 / 常规区 / 标签筛选）
│   │   │   ├── NotebookCard.tsx      # 封面色条、图标、来源/笔记/产物计数、右键快捷菜单
│   │   │   └── CreateNotebookModal.tsx # 新建托管 Notebook 或挂载本地文件夹
│   │   └── Workbench/                # Level 2：单本 IDE 式三栏工作台
│   │       ├── WorkbenchTopBar.tsx   # 返回大厅、当前本标题、快速切换下拉、Token 用量、布局切换
│   │       ├── LeftTreePane/         # 左栏：工程项目树 + Source Scope 勾选
│   │       │   ├── ProjectTree.tsx   # Sources / Notes / Studio 三分组可展开树 + 拖拽导入
│   │       │   ├── TreeNodeRow.tsx   # Checkbox + 图标 + 索引/扫描页状态徽标 + 右键菜单
│   │       │   └── VisionConfirmDialog.tsx # 扫描页视觉解析费用确认弹窗
│   │       ├── CenterCanvasPane/     # 中栏：多标签编辑与原文档预览（支持左右分屏）
│   │       │   ├── TabBar.tsx
│   │       │   ├── MarkdownEditor.tsx # Obsidian 风格编辑 + [[双链]] 补全 + 反向链接面板
│   │       │   ├── PdfCitationViewer.tsx # PDF.js + 归一化 bbox 黄色脉冲高亮定位层
│   │       │   ├── OfficePreviewer.tsx   # Word 章节段落视图 & PPT 逐页预览 + 锚点滚动高亮
│   │       │   └── StudioCanvas/         # ReportPreview / DeckSlideEditor / CardsWall / MindmapView
│   │       └── RightAgentPane/       # 右栏：Ask 研读 & Studio 产物双 Tab
│   │           ├── AskTab.tsx        # 顶部作用域模式条、严苛核查开关、流式气泡、引用气泡 [1]
│   │           ├── CitationPopover.tsx # 悬停预览原文摘要，点击联动中栏精准跳页高亮
│   │           └── StudioTab.tsx     # 一键触发 报告/PPT/卡片/导图 + 产物历史列表
│   └── components/
│       ├── SettingsModal/            # API Key 安全配置（仅写不回显）、四槽位路由、连通性测试
│       └── GlobalSearchPalette.tsx   # Ctrl+K 跨 Notebook 与单本快速检索面板
└── src-tauri/                        # Tauri 2.0 Rust 原生壳
    ├── Cargo.toml
    ├── tauri.conf.json
    └── src/
        ├── main.rs
        ├── commands.rs               # 实现 01-API-CONTRACT.md 第 4 节全部 IPC 命令
        ├── watcher.rs                # 基于 notify 的单本目录增量监听与防抖推送
        └── sidecar.rs                # Phase 3 启用：生产态随机端口分配、Token 注入与子进程守护
```

---

## 2. 视觉设计与交互关键细节

### 2.1 设计系统前置动作
在前端对话正式写第一个组件前，先执行工作区自带的 `ui-ux-pro-max` 设计智能检索脚本生成面向“学术研读 + IDE 知识工作台”的配色、字体与组件间距规范：
- 风格基调：**克制、低饱和、高信息密度但呼吸感充足**（类 Obsidian × Linear × NotebookLM 融合），默认提供浅色纸张感与深色护眼模式；
- 禁用廉价纯网页感：采用 Windows 原生风格紧凑自定义标题栏、清晰的 1px 细腻分割线、平滑可拖拽三栏 Resizer 与快捷键支持（`Ctrl+K` 全局搜索、`Ctrl+B` 折叠左栏、`Ctrl+J` 折叠右栏、`Ctrl+S` 立即保存笔记）。

### 2.2 点击引用气泡 → 中栏原文精准高亮联动流（核心体验）
```mermaid
sequenceDiagram
    participant User as 用户
    participant Ask as 右栏 AskTab
    participant Store as useWorkbenchStore
    participant Canvas as 中栏 PdfCitationViewer / OfficePreviewer

    User->>Ask: 点击回答中的引用徽章 [1]
    Ask->>Store: jumpToCitation(citationObject)
    Store->>Canvas: 自动打开/切换至 citation.document_id 对应 Tab
    alt 文档为 PDF (.pdf)
        Canvas->>Canvas: 滚动至 citation.page_no
        Canvas->>Canvas: 按归一化 bbox * (canvasW, canvasH) 绘制脉冲高亮框
    else 文档为 Word / PPT / MD
        Canvas->>Canvas: 滚动至对应 unit_id / slide_no / 标题行并高亮该段 2.5 秒
    end
```

### 2.3 右栏 Ask Tab 低幻觉状态透明化
在输入框正上方固定展示轻量状态条，让用户时刻清楚“Agent 在看什么”：
- `已勾选 3 份来源 · 约 18.5k tokens`
- 模式徽章：`全量原文直注 (低幻觉最优)`（绿色）或 `目录树 + 全文检索`（蓝色）
- 开关：`严苛核查模式`（开启后在回答底部展示核验得分徽章，如 `核验通过 · 100% 断言有据可查`）

### 2.4 Studio PPT 实时编辑与导出交互
1. 点击 Studio Tab 的“生成 PPT” → 填入主题/目标页数/受众/主题配色；
2. SSE `slide_ready` 每到达一页，中栏 `DeckSlideEditor` 实时多出一张按 16:9 比例渲染的精美幻灯片卡片；
3. 用户点击任意一页可直接编辑标题/要点/演讲者备注，或点“AI 重写本页”调 `POST /regenerate-slide`；
4. 点击右上角“导出原生 .pptx” → 调 `POST /export-pptx` → 完成后自动提示并可一键调用 Tauri `open_with_default_app` 用本机 PowerPoint/WPS 打开！

---

## 3. 前端独立开发与 VSCode 联调工作流

### 3.1 环境变量模板 (`src/frontend/.env.development`)
```env
# 联调模式：直连 VSCode 里运行的 Python Uvicorn 后端
VITE_API_BASE_URL=http://127.0.0.1:18765
VITE_API_TOKEN=dev-local-token

# 设为 1 可完全脱离后端，用 mockAdapter.ts 独立开发与验收前端 UI
VITE_USE_MOCK=0
```

### 3.2 两种开发启动命令（无需打包 `.exe`）
- **纯 UI 快速迭代（仅 Vite 浏览器预览 + Mock 或联调）**：
  ```powershell
  npm run dev
  ```
- **完整 Windows 桌面窗口调试（Tauri 2.0 原生窗口 + Vite 热重载 + DevTools）**：
  ```powershell
  npm run tauri dev
  ```
> `tauriBridge.ts` 内部通过 `window.__TAURI_INTERNALS__` 检测当前是否运行在 Tauri 桌面壳中：在 Tauri 中调用真实原生文件选择器与目录监听；在纯浏览器 `npm run dev` 中自动降级为标准 HTML `<input type="file">` 与模拟路径，确保两种调试姿势都零报错。

---

## 4. Phase 3 独立 Windows `.exe` 最终打包蓝图（开发期不执行）

待 Phase 1 与 Phase 2 的全部功能在 VSCode 源码调试模式下验收稳定后，再统一执行以下打包流程：

1. **后端冻结为独立 Sidecar 二进制**：
   - 使用 PyInstaller（`--onedir` 或精简 `--onefile`，优先 `--onedir` 避免启动解压卡顿，或结合嵌入式 Python）将 `src/backend/` 封装为 `src-tauri/binaries/notebook-engine-x86_64-pc-windows-msvc.exe`；
   - 校验打包体积与依赖（剔除测试套件与无用科学计算大包，确保包含 `fitz`、`docx`、`pptx`、`pydantic_ai`、`keyring`、`uvicorn`）。
2. **激活 Tauri Sidecar 守护 (`src-tauri/src/sidecar.rs`)**：
   - 绑定 `TcpListener::bind("127.0.0.1:0")` 申请系统空闲端口并释放，随后用随机 32 字节 `NOTEBOOK_API_TOKEN` 拉起 `notebook-engine`；
   - 轮询 `GET /api/v1/health` 确认就绪后显示主窗口；
   - 注册 Windows Job Object（`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`），保证即使主进程异常崩溃，操作系统也会强制清理 Python 子进程，**杜绝僵尸进程残留**。
3. **编译最终 Windows 安装程序**：
   - 在 `src/frontend/` 下执行 `npm run tauri build`，生成独立 NSIS `.exe` 安装包与 `.msi` 安装包；
   - 在未安装 Python/Node 的干净 Windows 环境进行端到端安装、运行、断网容错与卸载回归验收。
