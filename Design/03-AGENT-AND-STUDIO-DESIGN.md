# Python 后端引擎、低幻觉 Agent 与 Studio 详细设计

> **版本**：v1.1  
> **受众**：负责实现 `src/backend/` 的**后端开发对话**。  
> **必须前置阅读**：`Design/00-MASTER-DESIGN.md`、`Design/01-API-CONTRACT.md`、`Design/02-DATA-STORAGE-SPEC.md`。  
> **目录边界**：后端开发对话严格仅在相对路径 `src/backend/` 下编写代码与测试，严禁硬编码任何本机绝对路径。

---

## 1. Python 环境依赖、虚拟环境与包清单 (`src/backend/pyproject.toml`)

### 1.1 系统前置依赖与虚拟环境隔离（必须严格执行）
- **Python 版本与 Conda 环境**：`>= 3.11`（当前已创建隔离 Conda 环境 **`NAenv`**，Python `3.13.18`）。
- **隔离约定**：所有依赖均安装在 Conda 环境 **`NAenv`** 中，**严禁直接向全局 Anaconda `base` 安装项目包**；命令一律通过 `conda activate NAenv` 后调用 `python` 或通过 `conda run -n NAenv python ...` 执行，严禁写死本机解释器绝对路径。
- **路径规则**：`app/config.py` 中开发期默认 `workspace_root` 基于当前文件相对推导至项目根目录下的 `./local_workspace`（即 `Path(__file__).resolve().parents[3] / "local_workspace"`），支持通过环境变量 `NOTEBOOK_WORKSPACE_ROOT` 覆盖。

### 1.2 Conda 虚拟环境初始化命令（工作目录：`src/backend/`）
```powershell
conda create -n NAenv python=3.13 -y
conda run -n NAenv python -m pip install --upgrade pip
conda run -n NAenv python -m pip install -e ".[dev]"
```

### 1.3 核心依赖清单（声明于 `src/backend/pyproject.toml`）

| 分类 | 核心依赖包 | 用途 |
|---|---|---|
| Web 与流式服务 | `fastapi`, `uvicorn[standard]`, `pydantic>=2.9`, `sse-starlette` | REST API、严格 Schema 校验与 SSE 推送 |
| Agent 与多模型 | `pydantic-ai`, `openai`, `httpx`, `tenacity` | 强类型 Agent 编排、OpenAI-Compatible 网关与退避重试 |
| 多格式文档解析 | `pymupdf` (`fitz`), `python-docx`, `python-pptx`, `markitdown` | PDF 文本/坐标/渲染、Word/PPT 结构与备注解析 |
| Studio 导出 | `python-pptx`, `python-docx`, `markdown` | 生成原生可编辑 `.pptx` 与 `.docx` 报告 |
| Token 与安全存储 | `tiktoken`, `keyring`, `send2trash`, `python-frontmatter` | Token 预算估算、Windows 凭据管理器托管密钥、安全回收站删除 |
| 测试套件 | `pytest`, `pytest-asyncio`, `httpx` (ASGI `TestClient`) | 单元测试、解析回归集与低幻觉评测 |

---

## 2. 后端分层模块架构 (`src/backend/app/`)

```text
src/backend/app/
├── main.py                     # FastAPI 实例、Bearer Token 中间件、统一异常处理、CORS
├── config.py                   # AppSettings (NOTEBOOK_DEV_MODE / PORT / API_TOKEN / WORKSPACE_ROOT)
├── api/                        # 薄路由层：仅做参数接收、调用 Service、包装统一信封
│   ├── deps.py                 # 鉴权依赖、Notebook 上下文注入
│   ├── health.py               # /api/v1/health
│   ├── settings.py             # /api/v1/settings, /providers/*/secret, /test, /usage/summary
│   ├── notebooks.py            # /api/v1/notebooks, /search/global
│   ├── tree.py                 # /tree, /sources/import, /reindex, /preview, /raw, /scope, /notes, /folders, /nodes
│   ├── chat.py                 # /sessions, /chat/stream, /save-as-note
│   ├── studio.py               # /studio/artifacts, /reports/*, /decks/*, /cards/*
│   └── events.py               # /jobs/{job_id}, /events (单本 SSE 通知总线)
├── core/
│   ├── envelope.py             # ok() / fail() 统一响应模型与 AppError 异常体系
│   ├── security.py             # resolve_safe_path 路径越界防护、SHA-256 计算
│   ├── secrets.py              # Windows Credential Manager (keyring) 读写与脱敏掩码
│   └── token_counter.py        # 中英文混合 Token 计数与成本估算
├── storage/
│   ├── registry.py             # .app/registry.json 与 settings.json 原子读写
│   ├── sqlite_db.py            # 单本 index.sqlite 连接工厂、WAL Pragma、Schema 迁移
│   ├── atomic_io.py            # 原子临时文件替换写入 + send2trash 安全删除
│   └── job_bus.py              # 内存后台任务队列 + 单本异步事件广播器
├── parsers/
│   ├── base.py                 # ParsedDocument / ParsedUnit / TreeNodeDto 统一接口
│   ├── pdf_parser.py           # PyMuPDF 文本块 + 归一化 bbox + 低文本密度扫描页检测 + PNG 渲染
│   ├── docx_parser.py          # python-docx 标题层级 + 段落 + Markdown 表格
│   ├── pptx_parser.py          # python-pptx 逐页文本框 + 表格 + 演讲者备注 + 复杂图示页标记
│   ├── md_parser.py            # AST 标题切片 + YAML Frontmatter + [[双链]] 提取
│   └── vision_fallback.py      # 多模态视觉 API 兜底转写 + vision_cache Hash 缓存复用
├── retrieval/
│   ├── router.py               # 根据选中文档总 Token 自动路由 Zero-Loss vs Tree-Hybrid
│   ├── context_packer.py       # 生成带短锚点 [S1-P4-B2] 的高密度结构化上下文
│   ├── tree_navigator.py       # 借鉴 PageIndex：目录树序列化、章节展开与按页精读
│   └── fts_search.py           # SQLite FTS5 trigram 检索 + 短中文词回退 + 邻近单元扩展
├── providers/
│   ├── gateway.py              # 统一多厂商 OpenAI-Compatible Client 工厂与四槽位解析
│   └── presets.py              # DeepSeek / MiMo / OpenAI 预置模板与推理流字段适配
├── agent/
│   ├── grounded_agent.py       # PydanticAI 核心 Agent（只读四工具 + 强边界 System Prompt）
│   ├── citation_verifier.py    # 正则/锚点后置校验器：重排 [1][2] 编号、拦截伪造引用
│   └── critic_node.py          # 借鉴 rag-critic：严苛核查模式断言拆解与证据蕴含校验
└── studio/
    ├── report_pipeline.py      # 两阶段报告（大纲映射 -> 分节溯源撰写 -> .docx/.pdf 导出）
    ├── deck_pipeline.py        # 借鉴 PPTAgent：DeckSchema 生成、单页重写与字数预算校验
    ├── pptx_compiler.py        # 借鉴 ppt-master：将 DeckSchema 渲染为高颜值原生 .pptx
    └── cards_pipeline.py       # 概念卡 / 问答闪卡 / 对比矩阵 / 思维导图生成器
```

---

## 3. 多格式解析与视觉兜底核心细节 (`app/parsers/`)

### 3.1 统一锚点编号规则（便于 LLM 引用且极难混淆）
每次构建当前问答上下文时，将勾选的文档按顺序赋予简短文档代号 `S1, S2, ...`，每个原子单元生成清晰短锚点：
- **PDF**：`S1-P4-B2`（第 1 份文档 · 第 4 页 · 第 2 块）
- **PPTX**：`S2-SL5`（正文）/ `S2-SL5-N`（第 5 页演讲者备注）
- **DOCX**：`S3-H2-P4`（第 2 级章节 · 第 4 段或表格）
- **Markdown**：`S4-L12-45`（第 12~45 行对应标题节）

### 3.2 扫描页与图表页判定及按需视觉兜底
1. **自动检测规则（PDF）**：解析每页时统计可提取有效字符数 `char_count` 与页面内嵌图片覆盖面积比 `image_area_ratio`。若 `char_count < 30` 且 `image_area_ratio > 0.35`（或整页为扫描图像），将该页码加入 `documents.scanned_pages_json`。
2. **不自动乱烧费**：若 `len(scanned_pages) > 0`，文档仍先入库文本页并将 `index_status` 标为 `needs_vision`，通过 `/events` 推送 `vision_needed` 事件；仅当用户主动点击“启用视觉识别”且通过页数阈值确认后，才调用 `vision_fallback.py`。
3. **视觉转写与缓存**：用 `PyMuPDF` 按 `vision_render_dpi`（默认 150 DPI）渲染目标页为 PNG 存入 `.notebook/cache/vision_pages/`，先查 `vision_cache(doc_sha256, page_no, model_id)`，命中则零成本直接复用；未命中则调用 `vision` 槽位多模态模型，要求其忠实转写页面中的文字、表格（Markdown）与图表数据趋势，生成 `unit_type = 'vision_desc'` 写入 `source_units` 与 `source_units_fts`。

---

## 4. 极低幻觉（Strict Grounding）Agent 流水线 (`app/agent/` & `app/retrieval/`)

### 4.1 自适应双模检索路由
```mermaid
flowchart TD
    In["query + scoped source_ids"] --> Calc["统计勾选文档总 token_count"]
    Calc -->|"total <= zero_loss_token_limit (默认 48k)"| M1["Mode A: Zero-Loss 全量直注\n按文档拼接全部锚点原文注入 Context"]
    Calc -->|"total > zero_loss_token_limit"| M2["Mode B: Tree-Hybrid 代理检索\nPydanticAI 自主调用只读工具链:\n1. get_doc_tree (PageIndex 思路)\n2. search_scoped_chunks (FTS5)\n3. read_source_pages (整页精读)"]
    M1 --> LLM["强约束 System Prompt 流式生成"]
    M2 --> LLM
    LLM --> V["Citation Verifier 后置校验"]
    V -->|"strict_verify=true"| C["Critic 断言核验与修正闭环"]
    V -->|"strict_verify=false"| Out["持久化 chat_messages & 推送 citations + done"]
    C --> Out
```

### 4.2 PydanticAI 只读工具集（Mode B 专用）
全部工具强制绑定依赖上下文 `GroundedDeps(notebook_id, scoped_source_ids, db)`，**SQL 查询均硬编码 `WHERE document_id IN (scoped_source_ids)`**，从代码层面封死越界读取：
1. `list_scoped_sources()`：列出当前勾选的来源文件名、页数、Token 数与简述。
2. `get_doc_tree(document_id)`：返回该文档的层级章节树（标题、页码起止范围、摘要）——借鉴 `VectifyAI/PageIndex`，让 Agent 像人类专家翻目录一样先定位目标页码。
3. `search_scoped_chunks(query, top_k=12)`：执行 SQLite FTS5 `trigram` 检索（短中文词自动补 `LIKE` 回退），返回命中的 `anchor_code`、页码与片段摘要。
4. `read_source_pages(document_id, page_start, page_end)`：按页读取完整连续原文（每次限制最多 8 页），防止断章取义。

### 4.3 三重防幻觉护栏
1. **硬性边界提示词（System Prompt Invariants）**：
   - 严禁调用训练记忆补充来源文档中未出现的数字、结论、专有名词或背景事实；
   - 每个事实性句子或要点末尾必须标注对应原文短锚点 `[S1-P4-B2]`；
   - 若勾选的来源文件中缺乏回答问题所需依据，**必须明确声明“当前勾选的来源文件中未提及相关内容”**，并列出已查阅文档名称与缺失信息点。
2. **后置引用校验器（`citation_verifier.py`）**：
   - 维护本次请求实际暴露给模型的合法锚点白名单 `exposed_anchors: dict[str, SourceUnit]`；
   - 扫描生成结果中的所有 `[S*-*]` 标记：仅白名单中真实存在的锚点会被按出现顺序重排为前端展示编号 `[1], [2], ...` 并生成 `CitationObject`；
   - 任何模型编造的不存在锚点立刻剔除并记录告警。
3. **可选严苛核查节点（`critic_node.py`，借鉴 `samjanjua6/rag-critic`）**：
   - 当 `strict_verify = true` 时（推荐用于重要报告与关键数据核对），调用 `reasoning`（或 `chat`）槽位模型以 Pydantic 结构化输出执行二阶段审计：
     - 将初稿拆分为原子断言列表 `claims[]`；
     - 逐条对照被引用原文判断 `SUPPORTED | PARTIAL | UNSUPPORTED`；
     - 计算 `grounding_score = supported_count / total_claims`；若存在 `UNSUPPORTED` 断言，自动删除或温和改写为仅陈述原文支持部分，并把 `critic_report` 通过 `event: critic` 返回前端展示。

---

## 5. 多厂商 API Key 统一网关 (`app/providers/`)

### 5.1 统一抽象与方言处理
- 全部厂商统一通过 `openai.AsyncOpenAI(api_key=..., base_url=..., timeout=60.0)` 封装，并接入 `pydantic_ai.models.openai.OpenAIModel`。
- **DeepSeek 特殊适配**：识别流式响应 `delta.reasoning_content` 字段，将其通过 SSE `event: reasoning` 单独推给前端折叠展示；正文走 `event: token`。
- **小米 MiMo 特殊适配**：通过 `presets.py` 预置官方 `base_url` 与模型名列表；允许用户在设置页自由编辑 `base_url` 与增删模型名以跟进官方新模型发布。
- **退避重试与超时**：对 `429 RateLimitError` 与 `5xx` 网络瞬断采用 `tenacity` 指数退避（最多重试 3 次，间隔 1s/2s/4s）；对 `401/403` 鉴权失败立即快速失败，避免无效等待。

---

## 6. Studio 产物生成流水线 (`app/studio/`)

1. **深度报告 (`report_pipeline.py`)**：
   - Stage 1 (`POST /studio/reports/outline`)：使用 `reasoning` 槽位（若未配则回退 `chat` 槽位）结合来源目录树与摘要生成强类型 `ReportOutline`，显式映射每一节拟引用的 `source_ids`；
   - Stage 2 (`POST /studio/reports/generate/stream`)：逐节注入对应来源证据并流式生成 Markdown，全部章节结束后统一运行 `citation_verifier`，文末自动生成标准参考文献列表，原子写入 `studio/reports/<slug>.md`；
   - 导出 (`POST /export`)：调用 `python-docx` 将标题、正文、引用上标与表格转为排版规整的 `.docx`（`.pdf` 导出可基于 `weasyprint` 或纯 Python 轻量排版方案在 Phase 2 选配）。
2. **PPT 演示文稿 (`deck_pipeline.py` + `pptx_compiler.py`)**：
   - PydanticAI 强约束输出 `DeckSchema`（定义于 `02-DATA-STORAGE-SPEC.md` 第 5.1 节），内置校验规则：每页要点 ≤ 5 条、单条字数建议 ≤ 30 汉字、每页必须包含 `speaker_notes` 与 `citations`；
   - `pptx_compiler.py` 内置 3 套高审美 16:9 版式主题（`clean-editorial` 学术素雅、`modern-slate` 商务深蓝、`minimal-warm` 暖白极简），精确控制文本框坐标、自动折行字号微调（防文字溢出）、表格样式与底部来源角标；生成标准 `.pptx` 存入 `studio/decks/`。
3. **知识卡片与导图 (`cards_pipeline.py`)**：
   - 强约束输出 `CardsSchema` 或层级 `MindmapSchema`，每张卡片与导图关键节点均绑定经过校验的 `CitationObject`；
   - `promote-to-note` 将 JSON 渲染为干净的 Obsidian Markdown（支持 Callout 语法与 `[[双链]]` 建议）落盘至 `notes/`。

---

## 7. VSCode 调试与自动化测试规范 (`src/backend/tests/`)

### 7.1 VSCode 本地启动与调试命令（使用 Conda 环境 `NAenv`，零绝对路径）
```powershell
# 在相对路径 src/backend 下执行
conda activate NAenv
$env:NOTEBOOK_DEV_MODE="1"
$env:NOTEBOOK_API_TOKEN="dev-local-token"
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 18765
```
启动后可直接访问 `http://127.0.0.1:18765/docs` 调试全部接口；自动化测试同样在 `NAenv` 中运行：
```powershell
conda run -n NAenv python -m pytest -v
```

### 7.2 必建自动化测试集 (`pytest`)
1. `tests/test_security_and_storage.py`：路径穿越拦截、`atomic_io` 原子替换、SQLite WAL 迁移与并发读写。
2. `tests/test_parsers.py`：使用最小程序化生成的样本 PDF/DOCX/PPTX/MD，校验页码、归一化 `bbox`（`0 <= x0 < x1 <= 1`）、PPT 演讲者备注、表格 Markdown 转换与扫描页检测。
3. `tests/test_grounding_and_citations.py`：Mock LLM 响应验证——① 伪造锚点 `[S99-P99]` 被校验器 100% 剔除、② 合法锚点被正确重排并映射完整 `bbox`、③ 越界未勾选文档绝不出现在工具返回值中、④ 来源无依据场景触发显式拒答。
4. `tests/test_studio_pptx.py`：将标准 `DeckSchema` 编译为 `.pptx` 后，再用 `python-pptx` 回读验证页数、标题、表格与演讲者备注完整性。
5. `tests/test_api_contract.py`：使用 FastAPI `AsyncClient` 端到端校验 `01-API-CONTRACT.md` 中的鉴权、错误码信封与全部核心路由。
