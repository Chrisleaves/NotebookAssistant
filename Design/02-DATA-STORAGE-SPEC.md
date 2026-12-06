# 数据存储、目录树与数据库详细规范 (Data Storage Specification)

> **版本**：v1.1  
> **定位**：定义本地文件系统结构、JSON 配置文件 Schema、SQLite 完整建表 DDL、密钥安全托管规范与原子写入/并发策略。  
> **核心理念**：**Local-First（本地优先、透明可读）**——所有用户的原始文档、Markdown 笔记、Studio 产物均以标准文件落地在真实目录中；SQLite 仅保存可重建的索引、对话记录与元数据缓存，即使脱离本软件，用户数据仍可被 Obsidian / Word / PowerPoint / Git 直接访问。  
> **路径原则**：项目源码与配置文件一律采用**相对路径**（开发期默认工作区为项目根目录下的 `./local_workspace`），禁止写死任何本机盘符或绝对路径；正式版运行时由用户在界面动态选择工作区目录。

---

## 1. 全局工作区与单本 Notebook 物理目录结构

首次启动软件时引导确认全局工作区根目录 `WorkspaceRoot`（开发调试期默认使用相对路径 `./local_workspace`；正式版默认使用系统文档目录下的 `NotebookAssistant` 子目录，支持用户在设置中自由更改）。

```text
<WorkspaceRoot>/                          # 全局统一工作区根目录（大厅扫描此处）
├── .app/                                 # 全局配置与注册表（严禁存放任何明文 API Key）
│   ├── registry.json                     # 全部 Notebook 元信息、置顶/标签与挂载路径映射
│   ├── settings.json                     # 界面主题、模型槽位路由、厂商 Endpoint 与低幻觉阈值
│   ├── pricing.json                      # 可选：各厂商模型单价表（用于 Token 成本估算）
│   └── logs/                             # 后端滚动运行日志（仅保留最近 7 天，脱敏不记录 Key）
│       └── engine.log
└── notebooks/                            # 软件托管的 Notebook 根目录集合
    └── nb_01JF0A11/                      # 单本 Notebook（目录名用稳定 ID，标题改动不破坏路径）
        ├── sources/                      # 【原始来源区】支持任意多级子目录，Agent 只读不改
        │   ├── papers/
        │   │   └── attention.pdf
        │   └── specs/
        │       ├── 架构方案.docx
        │       └── 汇报材料.pptx
        ├── notes/                        # 【Obsidian 笔记区】标准 Markdown，支持 [[双链]] 与标签
        │   ├── 00-项目总览.md
        │   └── 论文精读摘录.md
        ├── studio/                       # 【Studio 产物区】均由勾选来源生成，可二次编辑或导出
        │   ├── reports/
        │   │   ├── 架构评估报告.md
        │   │   └── 架构评估报告.docx
        │   ├── decks/
        │   │   ├── 季度评审.deck.json    # 可反复微调与重编译的结构化源数据
        │   │   └── 季度评审.pptx         # python-pptx 编译产出的原生可编辑 PPT
        │   └── cards/
        │       ├── 核心概念卡.cards.json
        │       └── 知识导图.mindmap.json
        └── .notebook/                    # 【单本专属元数据区】（建议在 Git 中 ignore cache/）
            ├── meta.json                 # 单本轻量标识镜像 (notebook_id / schema_version / last_opened_at)；运行态勾选与索引以 index.sqlite 为唯一权威源
            ├── index.sqlite              # 单本隔离 SQLite 数据库（WAL 模式）
            ├── index.sqlite-wal          # SQLite WAL 日志（运行期自动生成）
            ├── index.sqlite-shm          # SQLite 共享内存（运行期自动生成）
            └── cache/                    # 可随时安全清理并重建的缓存
                ├── vision_pages/         # 扫描 PDF/图表 PPT 渲染的 PNG 缩略/识别原图
                └── exports_tmp/          # 临时导出缓冲目录（任务完成后自动清理）
```

### 外部本地目录挂载规则（`storage_mode = "mounted"`）
- 当用户在大厅选择“挂载本地已有文件夹”时，`.app/registry.json` 记录其 `root_path`；
- 软件只在该目录内创建 `.notebook/` 隐藏子目录，并自动识别其中已有 `.pdf`/`.docx`/`.pptx`/`.md` 文件（兼容用户原本的目录习惯，不强行移动原有文件；新创建的笔记与 Studio 产物默认写入该目录下的 `notes/` 与 `studio/`）。

---

## 2. 密钥安全存储规范（Windows Credential Manager）

| 项目 | 约定 |
|---|---|
| 唯一读写归属 | Python 后端 `app/core/secrets.py`（通过 `keyring` 库调用 Windows Credential Locker） |
| Service 名称 | `NotebookAssistant.LLMProviders` |
| Username 格式 | `provider:<provider_id>`（如 `provider:deepseek`、`provider:mimo`、`provider:openai`） |
| 前端可见性 | 前端仅能写入 (`PUT`) 或删除 (`DELETE`)，绝不能读取明文；只展示 `has_api_key` 与末 4 位脱敏掩码 |
| Dev / CI 回退 | 仅当 `NOTEBOOK_TEST_MODE=1` 运行 `pytest` 时允许注入内存 Mock Secret Store；正常开发与生产一律走 Windows 系统凭据管理器 |

---

## 3. 核心 JSON 配置文件 Schema

### 3.1 `.app/registry.json`

```json
{
  "schema_version": 1,
  "updated_at": "2026-12-06T06:00:00Z",
  "notebooks": [
    {
      "id": "nb_01JF0A11",
      "title": "AI 架构调研",
      "description": "收集多篇参考资料并输出评审 PPT",
      "icon": "book-open",
      "accent_color": "#2563EB",
      "tags": ["架构", "研读"],
      "pinned": true,
      "archived": false,
      "storage_mode": "managed",
      "root_path": "notebooks/nb_01JF0A11",
      "created_at": "2026-12-06T05:10:00Z",
      "updated_at": "2026-12-06T06:00:00Z"
    }
  ]
}
```

### 3.2 `.app/settings.json`

```json
{
  "schema_version": 1,
  "workspace_root": "./local_workspace",
  "theme": "system",
  "grounding_defaults": {
    "zero_loss_token_limit": 48000,
    "strict_verify_default": false,
    "vision_confirm_page_threshold": 5,
    "vision_render_dpi": 150
  },
  "model_slots": {
    "chat": { "provider_id": "deepseek", "model": "deepseek-chat" },
    "reasoning": { "provider_id": "deepseek", "model": "deepseek-reasoner" },
    "vision": { "provider_id": "openai", "model": "gpt-4o" },
    "embedding": null
  },
  "providers": [
    {
      "id": "deepseek",
      "name": "DeepSeek",
      "protocol": "openai_compatible",
      "base_url": "https://api.deepseek.com/v1",
      "models": ["deepseek-chat", "deepseek-reasoner"],
      "masked_key": "sk-****7f3a",
      "builtin": true
    },
    {
      "id": "mimo",
      "name": "Xiaomi MiMo",
      "protocol": "openai_compatible",
      "base_url": "https://api.xiaomimimo.com/v1",
      "models": ["mimo-v2-flash"],
      "masked_key": null,
      "builtin": true
    },
    {
      "id": "openai",
      "name": "OpenAI / ChatGPT",
      "protocol": "openai_compatible",
      "base_url": "https://api.openai.com/v1",
      "models": ["gpt-4o", "gpt-4.1", "o3-mini"],
      "masked_key": null,
      "builtin": true
    }
  ]
}
```

---

## 4. 单本隔离数据库 `.notebook/index.sqlite` 完整 DDL

> **连接初始化 Pragmas（每次打开连接必须执行）**：
> ```sql
> PRAGMA journal_mode = WAL;
> PRAGMA synchronous = NORMAL;
> PRAGMA foreign_keys = ON;
> PRAGMA busy_timeout = 5000;
> ```
> - 采用 **WAL（Write-Ahead Logging）模式**，确保后台异步解析入库与前台对话检索可并发读写无锁死；
> - 全部相对路径 `rel_path` 统一使用 **POSIX 正斜杠**（如 `sources/papers/a.pdf`），规避 Windows 反斜杠转义不一致问题。

```sql
-- 1. Schema 版本控制表（支持平滑前向迁移）
CREATE TABLE IF NOT EXISTS schema_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
INSERT OR IGNORE INTO schema_meta (key, value) VALUES ('schema_version', '1');

-- 2. 文档主表（覆盖 sources / notes / studio 三大区域全部文件）
CREATE TABLE IF NOT EXISTS documents (
    id                 TEXT PRIMARY KEY,          -- 如 doc_01JF0B22
    rel_path           TEXT NOT NULL UNIQUE,      -- 相对 Notebook 根目录的 POSIX 路径
    zone               TEXT NOT NULL CHECK (zone IN ('sources', 'notes', 'studio')),
    name               TEXT NOT NULL,             -- 文件名含扩展名
    file_ext           TEXT NOT NULL,             -- 小写扩展名: .pdf / .docx / .pptx / .md / .json
    sha256             TEXT NOT NULL,             -- 内容指纹，用于增量解析判断
    size_bytes         INTEGER NOT NULL DEFAULT 0,
    mtime_ns           INTEGER NOT NULL DEFAULT 0,
    page_count         INTEGER NOT NULL DEFAULT 0,-- PDF 页数 / PPT 幻灯片数 / Word 估页
    token_count        INTEGER NOT NULL DEFAULT 0,-- 解析后文本估算 Token 数
    index_status       TEXT NOT NULL DEFAULT 'pending'
                       CHECK (index_status IN ('pending', 'indexing', 'ready', 'needs_vision', 'failed')),
    scanned_pages_json TEXT NOT NULL DEFAULT '[]',-- 检测到的低文本密度/扫描页码列表，如 [3, 7]
    error_message      TEXT,
    selected_in_scope  INTEGER NOT NULL DEFAULT 1,-- 1=纳入 Agent 来源勾选作用域, 0=未勾选
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_zone_status ON documents(zone, index_status);
CREATE INDEX IF NOT EXISTS idx_documents_scope ON documents(selected_in_scope);

-- 3. 原子溯源单元表（低幻觉引用定位的基石）
CREATE TABLE IF NOT EXISTS source_units (
    id           TEXT PRIMARY KEY,                -- 如 u_01JF0B22_0012
    document_id  TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    anchor_code  TEXT NOT NULL,                   -- 易读短锚点，如 S1-P4-B2 / S2-SL5 / S3-H2
    unit_index   INTEGER NOT NULL,                -- 文档内顺序号 (0-based)
    unit_type    TEXT NOT NULL CHECK (unit_type IN (
                     'paragraph', 'table', 'slide', 'slide_notes', 'vision_desc', 'md_section'
                 )),
    page_no      INTEGER NOT NULL DEFAULT 1,      -- PDF 页码 / PPT Slide 编号 / Word 或 MD 逻辑节序
    heading_path TEXT NOT NULL DEFAULT '',        -- 章节面包屑，如 "2 架构设计 > 2.3 高可用"
    bbox_json    TEXT,                            -- PDF 归一化坐标 [x0,y0,x1,y1] (0~1)，非 PDF 为 NULL
    content      TEXT NOT NULL,                   -- 清洗后的结构化纯文本/Markdown 表格
    token_count  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_units_doc_page ON source_units(document_id, page_no, unit_index);

-- 4. SQLite FTS5 全文检索虚拟表（支撑大文档关键词快速召回，支持中英文子串）
CREATE VIRTUAL TABLE IF NOT EXISTS source_units_fts USING fts5(
    unit_id UNINDEXED,
    document_id UNINDEXED,
    heading_path,
    content,
    tokenize = 'trigram'
);
-- 说明：SQLite 内置 trigram 分词器原生支持中文任意 3 字及以上子串与英文词组，无需额外安装中文分词插件；
-- 对于 1~2 字超短中文词，检索层自动辅以 LIKE '%词%' 回退查询。

-- 5. 文档层级目录树表（借鉴 VectifyAI/PageIndex 推理式检索思想）
CREATE TABLE IF NOT EXISTS doc_tree_nodes (
    id           TEXT PRIMARY KEY,                -- 如 node_01
    document_id  TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    parent_id    TEXT REFERENCES doc_tree_nodes(id) ON DELETE CASCADE,
    title        TEXT NOT NULL,
    level        INTEGER NOT NULL DEFAULT 1,      -- 标题深度 1..6
    page_start   INTEGER NOT NULL DEFAULT 1,
    page_end     INTEGER NOT NULL DEFAULT 1,
    summary      TEXT NOT NULL DEFAULT '',        -- 章节摘要（解析期规则抽取或按需生成）
    token_count  INTEGER NOT NULL DEFAULT 0,
    sort_order   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_tree_doc ON doc_tree_nodes(document_id, sort_order);

-- 6. Obsidian Markdown 双向链接索引表
CREATE TABLE IF NOT EXISTS wikilinks (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    source_doc_id  TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    target_raw     TEXT NOT NULL,                 -- 原始 [[目标名]] 文本
    target_doc_id  TEXT REFERENCES documents(id) ON DELETE SET NULL,
    context_snippet TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_wikilinks_source ON wikilinks(source_doc_id);
CREATE INDEX IF NOT EXISTS idx_wikilinks_target ON wikilinks(target_doc_id);

-- 7. 多模态视觉兜底缓存表（按文件 SHA-256 + 页码去重，绝不重复扣费）
CREATE TABLE IF NOT EXISTS vision_cache (
    doc_sha256     TEXT NOT NULL,
    page_no        INTEGER NOT NULL,
    model_id       TEXT NOT NULL,
    image_rel_path TEXT NOT NULL,                 -- 相对 .notebook/cache/vision_pages/
    markdown_text  TEXT NOT NULL,
    prompt_tokens  INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL,
    PRIMARY KEY (doc_sha256, page_no, model_id)
);

-- 8. 可选向量嵌入表（Phase 3：当用户配置云端 Embedding 槽位时按需启用）
CREATE TABLE IF NOT EXISTS unit_embeddings (
    unit_id    TEXT NOT NULL REFERENCES source_units(id) ON DELETE CASCADE,
    model_id   TEXT NOT NULL,
    dim        INTEGER NOT NULL,
    vector_blob BLOB NOT NULL,                    -- float32 小端序二进制数组
    created_at TEXT NOT NULL,
    PRIMARY KEY (unit_id, model_id)
);

-- 9. 对话会话与消息表（完整持久化溯源引用与 Critic 审计记录）
CREATE TABLE IF NOT EXISTS chat_sessions (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id                     TEXT PRIMARY KEY,
    session_id             TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    role                   TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content                TEXT NOT NULL,
    reasoning_content      TEXT,                  -- 推理模型思考链内容
    scoped_source_ids_json TEXT NOT NULL DEFAULT '[]',
    grounding_mode         TEXT,                  -- 'zero_loss' | 'tree_hybrid'
    citations_json         TEXT NOT NULL DEFAULT '[]', -- CitationObject[] JSON
    critic_report_json     TEXT,                  -- 严苛核查模式审计结果 JSON
    provider_id            TEXT,
    model_id               TEXT,
    prompt_tokens          INTEGER NOT NULL DEFAULT 0,
    completion_tokens      INTEGER NOT NULL DEFAULT 0,
    created_at             TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_session ON chat_messages(session_id, created_at);

-- 10. Studio 产物元数据表（真实内容同步落地在 studio/ 目录文件）
CREATE TABLE IF NOT EXISTS studio_artifacts (
    id              TEXT PRIMARY KEY,
    artifact_type   TEXT NOT NULL CHECK (artifact_type IN ('report', 'deck', 'cards', 'mindmap')),
    title           TEXT NOT NULL,
    rel_path        TEXT NOT NULL,                -- 源文件相对路径 (.md / .deck.json / .cards.json)
    export_rel_path TEXT,                         -- 导出文件相对路径 (.docx / .pdf / .pptx)
    source_ids_json TEXT NOT NULL DEFAULT '[]',   -- 生成时所依据的勾选来源快照
    status          TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('generating', 'ready', 'failed')),
    meta_json       TEXT NOT NULL DEFAULT '{}',
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

-- 11. Token 与成本统计日志表
CREATE TABLE IF NOT EXISTS token_usage_logs (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    task_type          TEXT NOT NULL,             -- chat | critic | vision | report | deck | cards | embedding
    provider_id        TEXT NOT NULL,
    model_id           TEXT NOT NULL,
    prompt_tokens      INTEGER NOT NULL DEFAULT 0,
    completion_tokens  INTEGER NOT NULL DEFAULT 0,
    estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
    created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_created ON token_usage_logs(created_at);
```

---

## 5. Studio 结构化产物 JSON Schema

### 5.1 演示文稿源文件 (`studio/decks/<slug>.deck.json`)

```json
{
  "schema_version": 1,
  "title": "季度技术架构评审",
  "subtitle": "基于 3 份核心设计文档综合整理",
  "theme_preset": "clean-editorial",
  "aspect_ratio": "16:9",
  "source_ids": ["doc_01JF0B22", "doc_01JF0B23"],
  "slides": [
    {
      "slide_index": 1,
      "layout": "cover",
      "title": "季度技术架构评审",
      "subtitle": "高可用方案与演进路线",
      "bullets": [],
      "columns": null,
      "table": null,
      "speaker_notes": "开场概述本次评审所依据的三份内部规格文档。",
      "citations": [
        { "index": 1, "anchor_code": "S1-P1-B1", "document_id": "doc_01JF0B22", "document_name": "架构方案.pdf", "page_no": 1 }
      ]
    },
    {
      "slide_index": 2,
      "layout": "two_column",
      "title": "两套容灾方案核心指标对比",
      "subtitle": "",
      "bullets": [],
      "columns": [
        { "heading": "同城双活方案", "points": ["RTO ≤ 30 秒 [1]", "核心链路无单点故障 [1]"] },
        { "heading": "异地多活方案", "points": ["支持城市级容灾 [2]", "网络延迟与成本显著增加 [2]"] }
      ],
      "table": null,
      "speaker_notes": "强调所有数据均直接引自《架构方案.pdf》第 4 页与《成本评估.docx》。",
      "citations": [
        { "index": 1, "anchor_code": "S1-P4-B2", "document_id": "doc_01JF0B22", "document_name": "架构方案.pdf", "page_no": 4 },
        { "index": 2, "anchor_code": "S2-H3-P1", "document_id": "doc_01JF0B23", "document_name": "成本评估.docx", "page_no": 2 }
      ]
    }
  ]
}
```
> 支持的 `layout` 枚举：`cover`（封面）、`agenda`（目录）、`bullets`（要点列表）、`two_column`（双栏对比）、`table`（数据表格）、`kpi_cards`（关键指标卡片）、`summary`（总结页）。

### 5.2 知识卡片源文件 (`studio/cards/<slug>.cards.json`)

```json
{
  "schema_version": 1,
  "mode": "flashcard",
  "title": "Transformer 核心概念复习卡",
  "source_ids": ["doc_01JF0B22"],
  "items": [
    {
      "id": "card_01",
      "title": "Scaled Dot-Product Attention 的缩放因子作用",
      "front": "为什么要将点积结果除以 sqrt(d_k)？",
      "back": "当维度 d_k 较大时，点积幅值会显著增大，导致 Softmax 进入梯度极小的饱和区；缩放可稳定梯度传播。",
      "tags": ["注意力机制", "核心公式"],
      "citations": [
        { "index": 1, "anchor_code": "S1-P4-B1", "document_id": "doc_01JF0B22", "document_name": "attention.pdf", "page_no": 4, "bbox": [0.12, 0.31, 0.88, 0.44] }
      ]
    }
  ]
}
```

### 5.3 思维导图源文件 (`studio/cards/<slug>.mindmap.json`)

```json
{
  "schema_version": 1,
  "mode": "mindmap",
  "title": "高可用架构知识图谱",
  "source_ids": ["doc_01JF0B22"],
  "root": {
    "id": "mm_root",
    "label": "高可用架构设计",
    "citations": [],
    "children": [
      {
        "id": "mm_1",
        "label": "核心 SLA 指标 (99.95% / RTO ≤ 30s)",
        "citations": [
          { "index": 1, "anchor_code": "S1-P4-B2", "document_id": "doc_01JF0B22", "document_name": "架构方案.pdf", "page_no": 4 }
        ],
        "children": []
      }
    ]
  }
}
```

---

## 6. 原子写入、路径安全与崩溃恢复策略

1. **原子落盘（Atomic Write）**：所有对 `.app/*.json`、`.md` 笔记、`.deck.json`、`.cards.json` 的写入，必须先写入同目录临时文件 `<target>.tmp.<uuid>`，执行 `fsync` 后调用 `os.replace()` 原子替换目标文件，防止进程崩溃或断电产生半截损坏文件。
2. **路径穿越防护（Path Jail）**：后端 `core/security.py` 提供统一函数 `resolve_safe_path(notebook_root, rel_path)`，规范化解析后强校验 `resolved.is_relative_to(notebook_root)`，任何 `../`、符号链接逃逸或绝对路径直接返回 `400 PATH_TRAVERSAL_DENIED`。
3. **冲突检测与外部修改**：保存 Markdown 笔记时校验 `expected_mtime_ns`；若用户同时在外部 Obsidian/VSCode 修改了该文件，返回冲突提示由前端提供“保留本地外部版 / 覆盖保存 / 另存副本”选项。
4. **安全删除**：删除项目树文件或托管 Notebook 目录时，默认调用 `send2trash` 移入 Windows 回收站，避免误删不可逆。
