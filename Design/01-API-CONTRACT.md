# 前后端通信与接口契约规范 (API & IPC Contract)

> **版本**：v1.0  
> **定位**：前后端双对话并行开发的**唯一接口契约（Single Source of Truth）**。  
> **规则**：任何一侧不得私自修改本文档约定的路径、字段名、错误码或 SSE 事件结构；如需演进，须先更新本文档再同步另一侧。

---

## 1. 连接握手、鉴权与运行模式

前端所有业务请求统一走本地 HTTP/SSE 访问 Python FastAPI 引擎；少量 OS 原生能力（系统文件弹窗、资源管理器打开、获取后端连接参数、文件监听）走 Tauri IPC。

### 1.1 连接参数获取机制（开发期 vs 打包期无缝统一）

前端封装唯一入口 `getBackendConfig()`：

| 模式 | 触发条件 | `baseUrl` | `token` | 说明 |
|---|---|---|---|---|
| **VSCode 开发联调模式** | `import.meta.env.DEV` 且设置了 `VITE_API_BASE_URL` | `http://127.0.0.1:18765` | `VITE_API_TOKEN`（默认 `dev-local-token`） | 后端在 VSCode 中直接 `uvicorn --reload` 启动，不走 Sidecar 打包 |
| **前端 Mock 独立模式** | `VITE_USE_MOCK=1` | 本地内存 Mock Adapter | 无需 | 后端未就绪时前端可全流程开发调试 UI |
| **生产独立 `.exe` 模式** | Tauri 正式构建产物 | Tauri IPC `get_backend_connection()` 返回动态空闲端口 `http://127.0.0.1:<port>` | Tauri 启动 Sidecar 时注入的 32 字节随机十六进制 Token | 严禁对外网卡 `0.0.0.0` 暴露，仅绑定 `127.0.0.1` |

### 1.2 通用 HTTP 请求头与鉴权

- 除 `GET /api/v1/health` 外，**所有接口必须携带**：
  ```http
  Authorization: Bearer <token>
  ```
- CORS 配置：仅允许 `http://localhost:*`、`http://127.0.0.1:*`、`tauri://localhost`、`http://tauri.localhost`。
- **关于 SSE 与鉴权**：浏览器原生 `EventSource` 不支持自定义 `Authorization` 请求头且仅支持 `GET`，因此所有流式接口统一采用 **`fetch()` + `POST` + `ReadableStream` 解析 SSE**（前端可使用 `@microsoft/fetch-event-source` 或 30 行标准解析器），支持完整 `Authorization` 头与 `AbortController` 随时中断生成！

---

## 2. 统一响应封装与标准错误码

### 2.1 成功响应结构

```json
{
  "ok": true,
  "data": {},
  "meta": {
    "request_id": "req_01JF0A7X9K3M",
    "timestamp": "2026-12-06T06:00:00Z"
  }
}
```

### 2.2 失败响应结构

```json
{
  "ok": false,
  "error": {
    "code": "PROVIDER_RATE_LIMITED",
    "message": "DeepSeek API 触发限流，请稍后重试或切换其他模型槽位",
    "details": {
      "provider_id": "deepseek",
      "retry_after_sec": 8
    },
    "retryable": true
  },
  "meta": {
    "request_id": "req_01JF0A7X9K3N",
    "timestamp": "2026-12-06T06:00:05Z"
  }
}
```

### 2.3 标准错误码表

| HTTP 状态 | `error.code` | 含义与前端处理建议 |
|---|---|---|
| 401 | `UNAUTHORIZED` | Token 缺失或失效；生产态触发重连握手 |
| 400 / 422 | `VALIDATION_ERROR` | 参数校验失败；高亮表单字段 |
| 400 | `PATH_TRAVERSAL_DENIED` | 相对路径越界（含 `..` 或绝对路径）；拒绝操作 |
| 400 | `UNSUPPORTED_FILE_FORMAT` | 不支持的格式（如老旧 `.doc`/`.ppt`）；提示转换为 `.docx`/`.pptx` |
| 404 | `NOTEBOOK_NOT_FOUND` | 指定 Notebook 不存在；退回大厅并刷新列表 |
| 404 | `SOURCE_NOT_FOUND` | 指定文件/笔记不存在；刷新项目树 |
| 409 | `NOTEBOOK_ALREADY_EXISTS` | 同名或同路径 Notebook 已存在 |
| 409 | `VISION_CONFIRMATION_REQUIRED` | 扫描页数超过阈值，需用户弹窗确认后再传 `enable_vision=true` 触发 |
| 422 | `ENCRYPTED_DOCUMENT` | PDF/Office 文件受密码保护无法解析 |
| 422 | `FILE_PARSE_FAILED` | 文件损坏或解析异常，展示 `details.reason` |
| 400 | `PROVIDER_NOT_CONFIGURED` | 对应任务槽位未配置厂商或 API Key；引导打开设置弹窗 |
| 401 / 403 | `PROVIDER_AUTH_FAILED` | 厂商 API Key 无效或余额不足 |
| 429 | `PROVIDER_RATE_LIMITED` | 厂商限流（后端已自动重试仍失败）；提示稍后重试或切模型 |
| 502 / 504 | `PROVIDER_UPSTREAM_ERROR` | 上游厂商超时或服务异常 |
| 422 | `CONTEXT_OVERFLOW` | 单次请求超出模型最大上下文窗口 |
| 500 | `STUDIO_GENERATION_FAILED` | Studio 产物结构校验或导出失败 |
| 500 | `INTERNAL_ERROR` | 未预期内部错误，展示 `request_id` 便于查日志 |

---

## 3. 全量 REST API 契约 (`/api/v1`)

### 3.1 系统健康、全局设置与 API Key 管理

> **安全铁律**：API Key 由 Python 后端统一通过 `keyring` 写入 **Windows Credential Manager**。前端写入密钥后，所有 `GET` 接口**只返回 `has_api_key: boolean` 与脱敏尾号 `masked_key`（如 `"sk-****9a2f"`），绝不回传明文密钥**。

#### `GET /api/v1/health`（无需鉴权）
- **Response `data`**:
```json
{
  "status": "ok",
  "version": "0.1.0",
  "python_version": "3.13.9",
  "dev_mode": true,
  "workspace_root": "D:\\NotebookAssistant_Data"
}
```

#### `GET /api/v1/settings`
- **Response `data`**:
```json
{
  "workspace_root": "D:\\NotebookAssistant_Data",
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
      "has_api_key": true,
      "masked_key": "sk-****7f3a",
      "builtin": true
    },
    {
      "id": "mimo",
      "name": "Xiaomi MiMo",
      "protocol": "openai_compatible",
      "base_url": "https://api.xiaomimimo.com/v1",
      "models": ["mimo-v2-flash"],
      "has_api_key": false,
      "masked_key": null,
      "builtin": true
    },
    {
      "id": "openai",
      "name": "OpenAI / ChatGPT",
      "protocol": "openai_compatible",
      "base_url": "https://api.openai.com/v1",
      "models": ["gpt-4o", "gpt-4.1", "o3-mini"],
      "has_api_key": false,
      "masked_key": null,
      "builtin": true
    }
  ]
}
```

#### `PUT /api/v1/settings`
- **Request Body**：与 `GET /api/v1/settings` 中非只读字段一致（支持局部更新 `workspace_root`、`theme`、`grounding_defaults`、`model_slots`、`providers` 元信息，不含明文 `api_key`）。

#### `PUT /api/v1/providers/{provider_id}/secret`
- **Request Body**: `{ "api_key": "sk-xxxx" }`
- **Response `data`**: `{ "provider_id": "deepseek", "has_api_key": true, "masked_key": "sk-****xxxx" }`

#### `DELETE /api/v1/providers/{provider_id}/secret`
- **Response `data`**: `{ "provider_id": "deepseek", "has_api_key": false }`

#### `POST /api/v1/providers/{provider_id}/test`
- **Request Body**: `{ "model": "deepseek-chat", "api_key_override": null }`（支持未保存前先测试 Key 连通性）
- **Response `data`**: `{ "reachable": true, "latency_ms": 420, "model": "deepseek-chat" }`

#### `GET /api/v1/usage/summary?notebook_id=<optional>&days=30`
- **Response `data`**:
```json
{
  "total_prompt_tokens": 124500,
  "total_completion_tokens": 31800,
  "estimated_cost_usd": 0.142,
  "by_provider": [
    { "provider_id": "deepseek", "prompt_tokens": 120000, "completion_tokens": 31000, "estimated_cost_usd": 0.08 }
  ]
}
```

---

### 3.2 Notebook 大厅（Level 1 Home Hub）

#### `GET /api/v1/notebooks?q=&tag=&archived=false`
- **Response `data`**:
```json
{
  "items": [
    {
      "id": "nb_01JF0A11",
      "title": "AI 架构调研",
      "description": "整理多篇架构论文与内部方案 PPT",
      "icon": "book-open",
      "accent_color": "#2563EB",
      "tags": ["架构", "研读"],
      "pinned": true,
      "archived": false,
      "storage_mode": "managed",
      "root_path": "D:\\NotebookAssistant_Data\\notebooks\\nb_01JF0A11",
      "stats": {
        "source_count": 8,
        "note_count": 5,
        "studio_count": 3
      },
      "created_at": "2026-12-06T05:10:00Z",
      "updated_at": "2026-12-06T06:00:00Z"
    }
  ]
}
```

#### `POST /api/v1/notebooks`
- **Request Body**:
```json
{
  "title": "AI 架构调研",
  "description": "",
  "icon": "book-open",
  "accent_color": "#2563EB",
  "tags": ["架构"],
  "mount_path": null
}
```
> 当 `mount_path` 为 `null` 时，在 `WorkspaceRoot/notebooks/<id>/` 下自动创建标准工程目录并初始化 `.notebook/index.sqlite`；当传入本地已存在文件夹绝对路径时，挂载该目录并初始化其 `.notebook/`。

#### `GET /api/v1/notebooks/{notebook_id}`
- 返回单本详情，额外包含 `selected_source_ids: string[]` 与 `scope_token_estimate: { total_tokens, recommended_mode }`。

#### `PATCH /api/v1/notebooks/{notebook_id}`
- 更新 `title`、`description`、`icon`、`accent_color`、`tags`、`pinned`、`archived`。

#### `DELETE /api/v1/notebooks/{notebook_id}?delete_files=false`
- 默认 `delete_files=false`（安全移除注册表记录，保留硬盘原目录）；当 `delete_files=true` 时将托管目录移入 Windows 回收站。

#### `GET /api/v1/search/global?q=<keyword>&limit=30`
- 跨所有未归档 Notebook 的 `index.sqlite` 聚合检索标题与 FTS5 片段，返回 `{ items: [{ notebook_id, notebook_title, document_id, zone, rel_path, title, snippet, page_no }] }`。

---

### 3.3 工程化项目树、来源导入、笔记编辑与预览（Level 2 左栏 & 中栏）

#### `GET /api/v1/notebooks/{notebook_id}/tree`
- **Response `data`**:
```json
{
  "notebook_id": "nb_01JF0A11",
  "zones": {
    "sources": [
      {
        "id": "dir_sources_papers",
        "name": "papers",
        "rel_path": "sources/papers",
        "node_type": "folder",
        "children": [
          {
            "id": "doc_01JF0B22",
            "name": "attention_is_all_you_need.pdf",
            "rel_path": "sources/papers/attention_is_all_you_need.pdf",
            "node_type": "file",
            "zone": "sources",
            "file_ext": ".pdf",
            "size_bytes": 2215244,
            "page_count": 15,
            "token_count": 11840,
            "index_status": "ready",
            "scanned_pages": [],
            "error_message": null,
            "selected_in_scope": true,
            "updated_at": "2026-12-06T05:30:00Z"
          }
        ]
      }
    ],
    "notes": [],
    "studio": []
  },
  "scope_summary": {
    "selected_count": 3,
    "total_tokens": 24300,
    "recommended_mode": "zero_loss"
  }
}
```

#### `POST /api/v1/notebooks/{notebook_id}/sources/import`
- **主导入方式**（Tauri 桌面原生文件选择框或拖拽传入本机路径）：
- **Request Body**:
```json
{
  "file_paths": ["C:\\Users\\Alice\\Docs\\方案.docx", "C:\\Users\\Alice\\Docs\\汇报.pptx"],
  "target_dir": "sources/specs",
  "copy_into_notebook": true
}
```
- **Response `data`**:
```json
{
  "job_id": "job_01JF0C01",
  "imported": [
    { "document_id": "doc_01JF0B23", "rel_path": "sources/specs/方案.docx", "index_status": "indexing" }
  ],
  "skipped": []
}
```

#### `POST /api/v1/notebooks/{notebook_id}/sources/upload`
- **开发期纯浏览器兜底上传**（当使用 `npm run dev` 脱离 Tauri 调试，浏览器 `<input type="file">` 无法获取本机绝对路径时使用）：
- **Request**: `multipart/form-data`，包含 `files`（多文件）与表单字段 `target_dir`（默认 `"sources"`）。
- **Response `data`**: 与 `/sources/import` 完全一致。

#### `POST /api/v1/notebooks/{notebook_id}/sources/{document_id}/reindex`
- **Request Body**: `{ "enable_vision": false, "vision_pages": [] }`
- 说明：若检测到 `scanned_pages.length > vision_confirm_page_threshold` 且 `enable_vision` 未显式确认，可返回扫描页列表供前端弹窗确认；用户确认后传 `enable_vision: true` 触发多模态视觉解析并缓存。

#### `PATCH /api/v1/notebooks/{notebook_id}/scope`
- **Request Body**: `{ "source_ids": ["doc_01JF0B22", "doc_01JF0B23"] }`
- **Response `data`**: `{ "selected_source_ids": [...], "total_tokens": 18500, "recommended_mode": "zero_loss" }`

#### `GET /api/v1/notebooks/{notebook_id}/sources/{document_id}/preview`
- **用途**：中栏文档预览器及点击引用跳转时加载定位结构。
- **Response `data`**:
```json
{
  "document_id": "doc_01JF0B22",
  "name": "attention_is_all_you_need.pdf",
  "file_ext": ".pdf",
  "raw_url": "/api/v1/notebooks/nb_01JF0A11/sources/doc_01JF0B22/raw",
  "page_count": 15,
  "scanned_pages": [7],
  "units": [
    {
      "unit_id": "u_01",
      "anchor_code": "S1-P3-B2",
      "unit_type": "paragraph",
      "page_no": 3,
      "heading_path": "3 Model Architecture > 3.2 Attention",
      "bbox": [0.12, 0.34, 0.88, 0.49],
      "content": "Scaled Dot-Product Attention computes..."
    }
  ]
}
```
> **坐标约定**：PDF `bbox` 统一采用**归一化比例 `[x0, y0, x1, y1]`（取值 `0.0 ~ 1.0`，左上角为原点）**，前端 `PDF.js` 无论任意缩放倍率直接乘以当前页面 Canvas 宽高即可精准绘制高亮矩形！

#### `GET /api/v1/notebooks/{notebook_id}/sources/{document_id}/raw`
- 以二进制流返回原始文件（供 `PDF.js` 渲染），支持 `Range` 断点请求。
- **前端调用提示**：`PDF.js` 加载时必须透传鉴权头，即 `pdfjsLib.getDocument({ url: rawUrl, httpHeaders: { Authorization: 'Bearer ' + token } })`，避免返回 `401 UNAUTHORIZED`。

#### Markdown 笔记与树节点 CRUD
- `GET /api/v1/notebooks/{notebook_id}/notes/{document_id}` -> 返回 `{ document_id, rel_path, content, frontmatter, outgoing_links: [{ target_raw, target_doc_id }], backlinks: [{ source_doc_id, source_title, snippet }] }`
- `POST /api/v1/notebooks/{notebook_id}/notes` -> `{ rel_path: "notes/新笔记.md", content: "# 标题\n" }`
- `PUT /api/v1/notebooks/{notebook_id}/notes/{document_id}` -> `{ content: "...", expected_mtime_ns?: 1733460000000 }`（原子写入并刷新双链和 FTS5 索引）
- `POST /api/v1/notebooks/{notebook_id}/folders` -> `{ rel_path: "sources/调研报告" }`
- `PATCH /api/v1/notebooks/{notebook_id}/nodes/rename` -> `{ old_rel_path: "notes/a.md", new_rel_path: "notes/b.md" }`
- `DELETE /api/v1/notebooks/{notebook_id}/nodes` -> `{ rel_path: "notes/b.md", permanent: false }`（默认移入 Windows 回收站）
- `GET /api/v1/notebooks/{notebook_id}/graph` -> Phase 3 双链图谱 `{ nodes: [{ id, title, zone }], edges: [{ source, target }] }`

---

### 3.4 极低幻觉 Agent 对话（Level 2 右栏 Ask Tab）

#### 会话管理
- `GET /api/v1/notebooks/{notebook_id}/sessions`
- `POST /api/v1/notebooks/{notebook_id}/sessions` -> `{ title?: "新对话" }`
- `GET /api/v1/notebooks/{notebook_id}/sessions/{session_id}/messages`
- `DELETE /api/v1/notebooks/{notebook_id}/sessions/{session_id}`
- `POST /api/v1/notebooks/{notebook_id}/messages/{message_id}/save-as-note` -> `{ title?: string, target_dir?: "notes" }` -> 生成带参考出处脚注的 `.md` 并返回新 `document_id`

#### `POST /api/v1/notebooks/{notebook_id}/sessions/{session_id}/chat/stream`（核心 SSE 流式接口）
- **Request Body**:
```json
{
  "query": "根据勾选的方案文档，总结系统高可用设计的关键指标",
  "source_ids": ["doc_01JF0B22", "doc_01JF0B23"],
  "strict_verify": false,
  "model_override": null
}
```
- **Response Header**: `Content-Type: text/event-stream; charset=utf-8`
- **SSE 事件规范（所有 Studio 流式接口共享此信封格式）**：

| `event` 类型 | `data` JSON 结构 | 触发时机与前端渲染行为 |
|---|---|---|
| `meta` | `{ "message_id": "msg_01", "grounding_mode": "zero_loss" \| "tree_hybrid", "scoped_count": 2, "provider_id": "deepseek", "model": "deepseek-chat" }` | 流首包：展示本轮模式徽标 |
| `status` | `{ "stage": "retrieving" \| "reading_tree" \| "generating" \| "verifying_citations" \| "critic_checking", "detail": "正在阅读《架构方案.pdf》第 4~6 页..." }` | Agent 工具调用或核验阶段提示 |
| `reasoning` | `{ "delta": "先核对方案文档第 4 页的 SLA 定义..." }` | 仅推理模型（如 `deepseek-reasoner`）触发；渲染在可折叠“思考过程”区域 |
| `token` | `{ "delta": "根据《架构方案.pdf》，核心 SLA 目标为 99.95% [1]。" }` | 正文增量输出；引用编号 `[1]` 由前端渲染为可点击溯源气泡 |
| `citations` | `{ "items": [CitationObject, ...] }` | 正文结束后推送经后置校验通过的完整引用映射表 |
| `critic` | `{ "passed": true, "grounding_score": 0.96, "revised": false, "removed_claims": [] }` | 仅 `strict_verify=true` 时发送 |
| `done` | `{ "message_id": "msg_01", "usage": { "prompt_tokens": 8200, "completion_tokens": 410, "estimated_cost_usd": 0.002 } }` | 流结束，刷新会话与用量统计 |
| `error` | `{ "code": "PROVIDER_RATE_LIMITED", "message": "...", "retryable": true }` | 流内异常，保留已输出文本并展示错误提示条 |

- **`CitationObject` 精确数据结构（前后端点击跳转的核心契约）**：
```json
{
  "index": 1,
  "anchor_code": "S1-P4-B2",
  "unit_id": "u_01",
  "document_id": "doc_01JF0B22",
  "document_name": "架构方案.pdf",
  "file_ext": ".pdf",
  "page_no": 4,
  "heading_path": "2.3 高可用设计",
  "bbox": [0.10, 0.25, 0.89, 0.38],
  "excerpt": "核心网关集群需满足全年 SLA ≥ 99.95%，RTO ≤ 30 秒..."
}
```

---

### 3.5 Studio 产物引擎接口（Level 2 右栏 Studio Tab）

#### 通用产物查询
- `GET /api/v1/notebooks/{notebook_id}/studio/artifacts?type=<report|deck|cards|mindmap>`
- `GET /api/v1/notebooks/{notebook_id}/studio/artifacts/{artifact_id}`
- `DELETE /api/v1/notebooks/{notebook_id}/studio/artifacts/{artifact_id}`
- `POST /api/v1/notebooks/{notebook_id}/studio/artifacts/{artifact_id}/promote-to-note` -> 转为 `notes/` 下的标准 Markdown 笔记

#### ① 深度报告（两阶段）
- `POST /api/v1/notebooks/{notebook_id}/studio/reports/outline`
  - Request: `{ "title": "系统架构综合评估报告", "instruction": "重点关注成本与风险", "source_ids": [...] }`
  - Response `data`: `{ "outline_id": "out_01", "title": "...", "sections": [{ "id": "sec_1", "heading": "一、核心架构对比", "brief": "...", "mapped_source_ids": ["doc_01"] }] }`
- `POST /api/v1/notebooks/{notebook_id}/studio/reports/generate/stream` (**SSE**)
  - Request: `{ "title": "...", "source_ids": [...], "sections": [...], "strict_verify": true }`
  - SSE 事件流：`status` → `token` → `citations` → `done`（含落盘后的 `artifact_id` 与 `rel_path: "studio/reports/xxx.md"`）
- `POST /api/v1/notebooks/{notebook_id}/studio/reports/{artifact_id}/export`
  - Request: `{ "format": "docx" | "pdf" }`
  - Response `data`: `{ "export_rel_path": "studio/reports/xxx.docx", "abs_path": "..." }`

#### ② 演示文稿 PPT（Schema 生成 → 实时微调 → `python-pptx` 编译）
- `POST /api/v1/notebooks/{notebook_id}/studio/decks/generate/stream` (**SSE**)
  - Request: `{ "title": "季度技术评审汇报", "audience": "技术管理层", "slide_count": 10, "theme_preset": "clean-editorial", "source_ids": [...] }`
  - SSE 事件流：`status` → `slide_ready`（逐页推送已通过 Schema 校验的 Slide JSON，前端实时渲染预览）→ `done`（含 `artifact_id`、`rel_path: "studio/decks/xxx.deck.json"`）
- `PUT /api/v1/notebooks/{notebook_id}/studio/decks/{artifact_id}` -> 保存用户在前端编辑后的完整 `DeckSchema` JSON
- `POST /api/v1/notebooks/{notebook_id}/studio/decks/{artifact_id}/regenerate-slide` -> `{ "slide_index": 3, "instruction": "精简为三点并突出成本对比" }` -> 返回更新后的单页 Slide JSON
- `POST /api/v1/notebooks/{notebook_id}/studio/decks/{artifact_id}/export-pptx`
  - Request: `{ "template_path": null }`（默认用内置模板；Phase 3 支持传入自定义 `.pptx` 母版路径）
  - Response `data`: `{ "export_rel_path": "studio/decks/xxx.pptx", "abs_path": "..." }`

#### ③ 知识卡片与思维导图
- `POST /api/v1/notebooks/{notebook_id}/studio/cards/generate/stream` (**SSE**)
  - Request: `{ "mode": "concept" | "flashcard" | "compare" | "mindmap", "title": "...", "count": 12, "source_ids": [...] }`
  - SSE 事件流：`status` → `item_ready`（逐卡/逐分支推送）→ `done`（含 `artifact_id` 与 `rel_path`：`mode="mindmap"` 存为 `studio/cards/<slug>.mindmap.json`，其余存为 `studio/cards/<slug>.cards.json`）

---

### 3.6 后台任务与单本实时通知

- `GET /api/v1/notebooks/{notebook_id}/jobs/{job_id}` -> `{ job_id, job_type, status: "running"|"completed"|"failed", progress: 0.75, message, result }`
- `GET /api/v1/notebooks/{notebook_id}/events`（SSE 长连接，按当前打开的 Notebook 建立）
  - 推送事件：`index_progress`、`index_completed`、`index_failed`、`vision_needed`（附带 `document_id` 与 `scanned_pages[]`）、`fs_external_change`（外部软件修改文件后提醒刷新项目树或提示笔记冲突）。

---

## 4. Tauri 2.0 原生 IPC 命令契约 (`src-tauri`)

> 仅负责 WebView 无法直接完成的桌面原生能力，命令数量保持极简。

| Tauri Command | 入参 | 返回值 | 说明 |
|---|---|---|---|
| `get_backend_connection` | 无 | `{ base_url: string, token: string, dev_mode: boolean }` | 开发期读环境变量，打包期返回 Sidecar 随机端口与 Token |
| `pick_files` | `{ multiple: boolean, extensions: string[] }` | `string[]` | 打开 Windows 原生文件选择框，返回本机绝对路径列表 |
| `pick_directory` | `{ default_path?: string }` | `string \| null` | 选择全局工作区目录或挂载已有本地文件夹 |
| `open_in_explorer` | `{ abs_path: string }` | `void` | 在 Windows 资源管理器中定位选中文件/目录 |
| `open_with_default_app` | `{ abs_path: string }` | `void` | 用本机默认软件打开导出的 `.pptx` / `.docx` / 原文档 |
| `watch_notebook_dir` | `{ notebook_id: string, root_path: string }` | `void` | 切换 Notebook 时启动 Rust `notify` 目录监听，向前端触发 `fs-changed` 事件 |
| `unwatch_notebook_dir` | `{ notebook_id: string }` | `void` | 退出单本工作台时释放监听句柄 |
