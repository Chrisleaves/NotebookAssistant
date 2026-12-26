"""Global workspace registry (.app/registry.json) and settings (.app/settings.json) manager."""

from __future__ import annotations

import copy
import json
import threading
import time
from collections import OrderedDict
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from app.config import DEFAULT_WORKSPACE_DIR, PROJECT_ROOT
from app.core.envelope import AppError, ErrorCode, generate_id, utc_now_iso
from app.core.secrets import SecretStore, mask_api_key
from app.storage.atomic_io import atomic_write_json, safe_delete_path
from app.storage.sqlite_db import NotebookDB

BUILTIN_PROVIDERS: list[dict[str, Any]] = [
    {
        "id": "deepseek",
        "name": "DeepSeek",
        "protocol": "openai_compatible",
        "base_url": "https://api.deepseek.com/v1",
        "models": ["deepseek-chat", "deepseek-reasoner"],
        "masked_key": None,
        "builtin": True,
    },
    {
        "id": "mimo",
        "name": "Xiaomi MiMo",
        "protocol": "openai_compatible",
        "base_url": "https://api.xiaomimimo.com/v1",
        "models": ["mimo-v2.6-pro", "mimo-v2.6-flash", "mimo-v2.6-pro-ultraspeed"],
        "masked_key": None,
        "builtin": True,
    },
    {
        "id": "openai",
        "name": "OpenAI / ChatGPT",
        "protocol": "openai_compatible",
        "base_url": "https://api.openai.com/v1",
        "models": ["gpt-5", "gpt-5-mini", "gpt-5-nano"],
        "masked_key": None,
        "builtin": True,
    },
]

_LEGACY_BUILTIN_MODELS: dict[str, list[str]] = {
    "mimo": ["mimo-v2-flash"],
    "openai": ["gpt-4o", "gpt-4.1", "o3-mini"],
}

DEFAULT_GROUNDING: dict[str, Any] = {
    "zero_loss_token_limit": 48000,
    "strict_verify_default": False,
    "vision_confirm_page_threshold": 5,
    "vision_render_dpi": 150,
}

VALID_FONT_SCALES: tuple[str, ...] = ("standard", "comfortable", "large")
DEFAULT_FONT_SCALE = "comfortable"

VALID_FONT_FAMILIES: tuple[str, ...] = (
    "songti",
    "noto-sans",
    "noto-serif",
    "yahei",
    "heiti",
    "kaiti",
    "fangsong",
    "lxgw-wenkai",
    "inter",
    "roboto",
)
DEFAULT_FONT_FAMILY = "songti"

VALID_LANGUAGES: tuple[str, ...] = ("zh-CN", "zh-TW", "en", "ja")
DEFAULT_LANGUAGE = "zh-CN"

DEFAULT_MODEL_SLOTS: dict[str, Any] = {
    "chat": {"provider_id": "deepseek", "model": "deepseek-chat"},
    "reasoning": {"provider_id": "deepseek", "model": "deepseek-reasoner"},
    "vision": None,
    "embedding": None,
}


def _display_workspace_path(path: Path) -> str:
    resolved = path.resolve()
    if resolved == DEFAULT_WORKSPACE_DIR.resolve():
        return "./local_workspace"
    try:
        rel = resolved.relative_to(PROJECT_ROOT.resolve())
        return f"./{rel.as_posix()}"
    except ValueError:
        return resolved.as_posix()


_LAST_OPENED_THROTTLE_SEC = 60.0
_MAX_OPEN_NOTEBOOK_DBS = 4
_MAX_COVER_IMAGE_CHARS = 600_000


def _sanitize_cover_image(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = str(value).strip()
    if not cleaned:
        return None
    if len(cleaned) > _MAX_COVER_IMAGE_CHARS:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "封皮图片数据过大，请选择更小的图片",
            status_code=400,
        )
    lowered = cleaned.lower()
    if not (
        cleaned.startswith("/")
        or lowered.startswith("data:image/")
        or lowered.startswith("https://")
        or lowered.startswith("http://")
    ):
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "不支持的封皮图片路径格式",
            status_code=400,
        )
    return cleaned


class WorkspaceManager:
    """Manages <WorkspaceRoot>/.app/ files and per-notebook directory lifecycle."""

    def __init__(self, workspace_root: Path, secret_store: SecretStore) -> None:
        self.workspace_root = workspace_root.resolve()
        self.secret_store = secret_store
        self._lock = threading.RLock()
        self._db_cache: OrderedDict[Path, NotebookDB] = OrderedDict()
        self._settings_cache: tuple[Path, tuple[int, int], dict[str, Any]] | None = None
        self._registry_cache: tuple[Path, tuple[int, int], dict[str, Any]] | None = None
        self._last_opened_write_ts: dict[str, float] = {}
        self._initialized_root: Path | None = None
        self.ensure_initialized()

    @property
    def app_dir(self) -> Path:
        return self.workspace_root / ".app"

    @property
    def registry_path(self) -> Path:
        return self.app_dir / "registry.json"

    @property
    def settings_path(self) -> Path:
        return self.app_dir / "settings.json"

    @property
    def pricing_path(self) -> Path:
        return self.app_dir / "pricing.json"

    @property
    def notebooks_dir(self) -> Path:
        return self.workspace_root / "notebooks"

    def ensure_initialized(self) -> None:
        with self._lock:
            if (
                self._initialized_root == self.workspace_root
                and self.registry_path.exists()
                and self.settings_path.exists()
            ):
                return

            self.app_dir.mkdir(parents=True, exist_ok=True)
            (self.app_dir / "logs").mkdir(parents=True, exist_ok=True)
            self.notebooks_dir.mkdir(parents=True, exist_ok=True)

            if not self.registry_path.exists():
                atomic_write_json(
                    self.registry_path,
                    {
                        "schema_version": 1,
                        "updated_at": utc_now_iso(),
                        "notebooks": [],
                    },
                )
                self._registry_cache = None

            if not self.settings_path.exists():
                atomic_write_json(
                    self.settings_path,
                    {
                        "schema_version": 1,
                        "workspace_root": _display_workspace_path(self.workspace_root),
                        "theme": "system",
                        "font_scale": DEFAULT_FONT_SCALE,
                        "font_family": DEFAULT_FONT_FAMILY,
                        "language": DEFAULT_LANGUAGE,
                        "grounding_defaults": copy.deepcopy(DEFAULT_GROUNDING),
                        "model_slots": copy.deepcopy(DEFAULT_MODEL_SLOTS),
                        "providers": copy.deepcopy(BUILTIN_PROVIDERS),
                    },
                )
                self._settings_cache = None

            self._initialized_root = self.workspace_root

    def _read_json(self, path: Path) -> dict[str, Any]:
        return json.loads(path.read_text(encoding="utf-8"))

    def _read_json_cached(self, path: Path, kind: str) -> dict[str, Any]:
        """Stat-validated JSON read returning a defensive deep copy to keep callers isolated."""
        with self._lock:
            st = path.stat()
            sig = (int(st.st_mtime_ns), int(st.st_size))
            resolved = path.resolve()
            cached = self._settings_cache if kind == "settings" else self._registry_cache
            if cached is not None and cached[0] == resolved and cached[1] == sig:
                return copy.deepcopy(cached[2])

            parsed = json.loads(path.read_text(encoding="utf-8"))
            entry = (resolved, sig, parsed)
            if kind == "settings":
                self._settings_cache = entry
            else:
                self._registry_cache = entry
            return copy.deepcopy(parsed)

    def _write_settings(self, payload: dict[str, Any]) -> None:
        with self._lock:
            atomic_write_json(self.settings_path, payload)
            st = self.settings_path.stat()
            self._settings_cache = (
                self.settings_path.resolve(),
                (int(st.st_mtime_ns), int(st.st_size)),
                copy.deepcopy(payload),
            )

    def get_db_for_root(self, nb_root: Path) -> NotebookDB:
        resolved = nb_root.resolve()
        evicted: list[NotebookDB] = []
        with self._lock:
            db = self._db_cache.get(resolved)
            if db is not None:
                self._db_cache.move_to_end(resolved)
            else:
                db = NotebookDB(resolved)
                self._db_cache[resolved] = db
                while len(self._db_cache) > _MAX_OPEN_NOTEBOOK_DBS:
                    _, old_db = self._db_cache.popitem(last=False)
                    evicted.append(old_db)
        for old_db in evicted:
            old_db.close_all()
        if db.db_path.exists():
            db.ensure_indexes()
        return db

    def _get_db_for_root(self, nb_root: Path) -> NotebookDB:
        return self.get_db_for_root(nb_root)

    @contextmanager
    def borrow_db_no_evict(self, nb_root: Path) -> Iterator[NotebookDB | None]:
        """Use cached NotebookDB if already open; otherwise open a short-lived DB without evicting LRU."""
        resolved = nb_root.resolve()
        with self._lock:
            cached = self._db_cache.get(resolved)
        if cached is not None:
            yield cached
            return
        temp_db = NotebookDB(resolved)
        if not temp_db.db_path.exists():
            yield None
            return
        try:
            yield temp_db
        finally:
            temp_db.close_all()

    def close_notebook_db(self, nb_root: Path) -> None:
        """Close and evict pooled SQLite connections for a single notebook root."""
        resolved = nb_root.resolve()
        with self._lock:
            db = self._db_cache.pop(resolved, None)
        if db is not None:
            db.close_all()

    def close_all_dbs(self) -> None:
        """Close and evict all pooled NotebookDB instances across the workspace."""
        with self._lock:
            dbs = list(self._db_cache.values())
            self._db_cache.clear()
        for db in dbs:
            db.close_all()

    # ------------------------------------------------------------------
    # Settings & Providers
    # ------------------------------------------------------------------
    def get_settings_raw(self) -> dict[str, Any]:
        self.ensure_initialized()
        data = self._read_json_cached(self.settings_path, "settings")
        data.setdefault("schema_version", 1)
        data["workspace_root"] = _display_workspace_path(self.workspace_root)
        data.setdefault("theme", "system")
        if data.get("font_scale") not in VALID_FONT_SCALES:
            data["font_scale"] = DEFAULT_FONT_SCALE
        if data.get("font_family") not in VALID_FONT_FAMILIES:
            data["font_family"] = DEFAULT_FONT_FAMILY
        if data.get("language") not in VALID_LANGUAGES:
            data["language"] = DEFAULT_LANGUAGE
        gd = copy.deepcopy(DEFAULT_GROUNDING)
        gd.update(data.get("grounding_defaults") or {})
        data["grounding_defaults"] = gd
        slots = copy.deepcopy(DEFAULT_MODEL_SLOTS)
        slots.update(data.get("model_slots") or {})
        data["model_slots"] = slots
        if not data.get("providers"):
            data["providers"] = copy.deepcopy(BUILTIN_PROVIDERS)

        # Safe one-time migration for untouched legacy built-in presets on existing workspaces
        migrated = False
        builtin_models_by_id = {p["id"]: list(p["models"]) for p in BUILTIN_PROVIDERS}
        for provider in data.get("providers") or []:
            pid = provider.get("id")
            if pid in _LEGACY_BUILTIN_MODELS and provider.get("models") == _LEGACY_BUILTIN_MODELS[pid]:
                provider["models"] = list(builtin_models_by_id[pid])
                migrated = True

        vision_slot = data["model_slots"].get("vision")
        if (
            isinstance(vision_slot, dict)
            and vision_slot.get("provider_id") == "openai"
            and vision_slot.get("model") == "gpt-4o"
            and not self.secret_store.has_provider_key("openai")
        ):
            data["model_slots"]["vision"] = None
            migrated = True

        if migrated:
            self._write_settings(data)
        return data

    def get_settings_view(self) -> dict[str, Any]:
        raw = self.get_settings_raw()
        providers_view: list[dict[str, Any]] = []
        for p in raw["providers"]:
            pid = p["id"]
            secret = self.secret_store.get_provider_key(pid)
            has_key = bool(secret)
            masked = mask_api_key(secret) if secret else None
            providers_view.append(
                {
                    "id": pid,
                    "name": p["name"],
                    "protocol": p.get("protocol", "openai_compatible"),
                    "base_url": p["base_url"],
                    "models": list(p.get("models") or []),
                    "has_api_key": has_key,
                    "masked_key": masked,
                    "builtin": bool(p.get("builtin", False)),
                }
            )
        return {
            "workspace_root": raw["workspace_root"],
            "theme": raw["theme"],
            "font_scale": raw.get("font_scale", DEFAULT_FONT_SCALE),
            "font_family": raw.get("font_family", DEFAULT_FONT_FAMILY),
            "language": raw.get("language", DEFAULT_LANGUAGE),
            "grounding_defaults": raw["grounding_defaults"],
            "model_slots": raw["model_slots"],
            "providers": providers_view,
        }

    def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            raw = self.get_settings_raw()

            if "workspace_root" in patch and patch["workspace_root"]:
                ws_str = str(patch["workspace_root"]).strip()
                current_display = _display_workspace_path(self.workspace_root)
                normalized_ws = ws_str.replace("\\", "/").rstrip("/")
                if normalized_ws in {"./local_workspace", "local_workspace"}:
                    candidate = DEFAULT_WORKSPACE_DIR.resolve()
                elif ws_str == current_display:
                    candidate = self.workspace_root.resolve()
                else:
                    candidate = Path(ws_str)
                    if not candidate.is_absolute():
                        candidate = (PROJECT_ROOT / candidate).resolve()
                    else:
                        candidate = candidate.resolve()
                if candidate.exists() and not candidate.is_dir():
                    raise AppError(
                        ErrorCode.VALIDATION_ERROR,
                        f"工作区路径不能是已有文件: {ws_str}",
                        status_code=400,
                        details={"workspace_root": ws_str},
                    )
                if candidate != self.workspace_root:
                    prev_root = self.workspace_root
                    try:
                        (candidate / ".app").mkdir(parents=True, exist_ok=True)
                        self.close_all_dbs()
                        self._settings_cache = None
                        self._registry_cache = None
                        self._initialized_root = None
                        self.workspace_root = candidate
                        self.ensure_initialized()
                    except OSError as exc:
                        self.workspace_root = prev_root
                        self._settings_cache = None
                        self._registry_cache = None
                        self._initialized_root = None
                        self.ensure_initialized()
                        raise AppError(
                            ErrorCode.VALIDATION_ERROR,
                            f"无法初始化工作区目录: {exc}",
                            status_code=400,
                            details={"workspace_root": ws_str},
                        ) from exc
                raw = self.get_settings_raw()
                raw["workspace_root"] = _display_workspace_path(self.workspace_root)

            if "theme" in patch and patch["theme"] is not None:
                raw["theme"] = patch["theme"]

            if "font_scale" in patch and patch["font_scale"] is not None:
                fs = str(patch["font_scale"]).strip()
                if fs not in VALID_FONT_SCALES:
                    raise AppError(
                        ErrorCode.VALIDATION_ERROR,
                        f"无效的字号档位 font_scale: {fs}（仅支持 standard / comfortable / large）",
                        status_code=400,
                    )
                raw["font_scale"] = fs

            if "font_family" in patch and patch["font_family"] is not None:
                ff = str(patch["font_family"]).strip()
                if ff not in VALID_FONT_FAMILIES:
                    raise AppError(
                        ErrorCode.VALIDATION_ERROR,
                        f"无效的界面字体 font_family: {ff}",
                        status_code=400,
                    )
                raw["font_family"] = ff

            if "language" in patch and patch["language"] is not None:
                lang = str(patch["language"]).strip()
                if lang not in VALID_LANGUAGES:
                    raise AppError(
                        ErrorCode.VALIDATION_ERROR,
                        f"无效的界面语言 language: {lang}（仅支持 zh-CN / zh-TW / en / ja）",
                        status_code=400,
                    )
                raw["language"] = lang

            if "grounding_defaults" in patch and patch["grounding_defaults"] is not None:
                raw["grounding_defaults"].update(patch["grounding_defaults"])

            if "model_slots" in patch and patch["model_slots"] is not None:
                raw["model_slots"].update(patch["model_slots"])

            if "providers" in patch and patch["providers"] is not None:
                existing_by_id = {p["id"]: p for p in raw["providers"]}
                updated_providers: list[dict[str, Any]] = []
                for p in patch["providers"]:
                    if "api_key" in p:
                        raise AppError(
                            ErrorCode.VALIDATION_ERROR,
                            "禁止通过 /settings 接口明文传输 api_key，请使用 /providers/{id}/secret",
                            status_code=400,
                        )
                    pid = p["id"]
                    prev = existing_by_id.get(pid, {})
                    updated_providers.append(
                        {
                            "id": pid,
                            "name": p["name"],
                            "protocol": p.get("protocol", "openai_compatible"),
                            "base_url": p["base_url"].rstrip("/"),
                            "models": list(p.get("models") or []),
                            "masked_key": prev.get("masked_key"),
                            "builtin": bool(prev.get("builtin", p.get("builtin", False))),
                        }
                    )
                raw["providers"] = updated_providers

            self._write_settings(raw)
        return self.get_settings_view()

    def get_provider(self, provider_id: str) -> dict[str, Any] | None:
        raw = self.get_settings_raw()
        for p in raw["providers"]:
            if p["id"] == provider_id:
                return p
        return None

    def update_provider_models(self, provider_id: str, models: list[str]) -> list[str]:
        with self._lock:
            raw = self.get_settings_raw()
            provider = next((p for p in raw["providers"] if p["id"] == provider_id), None)
            if provider is None:
                raise AppError(
                    ErrorCode.PROVIDER_NOT_CONFIGURED,
                    f"未找到模型厂商配置: {provider_id}",
                    status_code=400,
                    details={"provider_id": provider_id},
                )
            deduped: list[str] = []
            seen: set[str] = set()
            for m in models:
                cleaned = str(m).strip()
                if cleaned and cleaned not in seen:
                    seen.add(cleaned)
                    deduped.append(cleaned)
            provider["models"] = deduped
            self._write_settings(raw)
            return deduped

    def set_provider_secret(self, provider_id: str, api_key: str) -> dict[str, Any]:
        cleaned = api_key.strip()
        if not cleaned:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                "API Key 不能为空",
                status_code=400,
                details={"provider_id": provider_id},
            )
        with self._lock:
            raw = self.get_settings_raw()
            provider = next((p for p in raw["providers"] if p["id"] == provider_id), None)
            if provider is None:
                raise AppError(
                    ErrorCode.PROVIDER_NOT_CONFIGURED,
                    f"未找到模型厂商配置: {provider_id}",
                    status_code=400,
                    details={"provider_id": provider_id},
                )
            masked = self.secret_store.set_provider_key(provider_id, cleaned)
            provider["masked_key"] = masked
            self._write_settings(raw)
        return {
            "provider_id": provider_id,
            "has_api_key": True,
            "masked_key": masked,
        }

    def delete_provider_secret(self, provider_id: str) -> dict[str, Any]:
        with self._lock:
            raw = self.get_settings_raw()
            provider = next((p for p in raw["providers"] if p["id"] == provider_id), None)
            if provider is None:
                raise AppError(
                    ErrorCode.PROVIDER_NOT_CONFIGURED,
                    f"未找到模型厂商配置: {provider_id}",
                    status_code=400,
                    details={"provider_id": provider_id},
                )
            self.secret_store.delete_provider_key(provider_id)
            provider["masked_key"] = None
            self._write_settings(raw)
        return {
            "provider_id": provider_id,
            "has_api_key": False,
        }

    def get_pricing_overrides(self) -> dict[str, dict[str, float]] | None:
        if not self.pricing_path.exists():
            return None
        try:
            return self._read_json(self.pricing_path)
        except Exception:
            return None

    # ------------------------------------------------------------------
    # Notebook Registry & Lifecycle
    # ------------------------------------------------------------------
    def _read_registry(self) -> dict[str, Any]:
        self.ensure_initialized()
        return self._read_json_cached(self.registry_path, "registry")

    def _write_registry(self, registry: dict[str, Any]) -> None:
        registry["updated_at"] = utc_now_iso()
        with self._lock:
            atomic_write_json(self.registry_path, registry)
            st = self.registry_path.stat()
            self._registry_cache = (
                self.registry_path.resolve(),
                (int(st.st_mtime_ns), int(st.st_size)),
                copy.deepcopy(registry),
            )

    def resolve_notebook_root(self, entry: dict[str, Any]) -> Path:
        if entry.get("storage_mode") == "mounted":
            return Path(entry["root_path"]).resolve()
        return (self.workspace_root / entry["root_path"]).resolve()

    def get_notebook_entry(self, notebook_id: str) -> dict[str, Any]:
        registry = self._read_registry()
        for nb in registry.get("notebooks", []):
            if nb["id"] == notebook_id:
                return nb
        raise AppError(
            ErrorCode.NOTEBOOK_NOT_FOUND,
            f"未找到 Notebook: {notebook_id}",
            status_code=404,
            details={"notebook_id": notebook_id},
        )

    def list_notebook_entries(self, *, archived: bool | None = False) -> list[dict[str, Any]]:
        """Return lightweight registry entries without opening per-notebook SQLite databases."""
        registry = self._read_registry()
        out: list[dict[str, Any]] = []
        for nb in registry.get("notebooks", []):
            if archived is not None and bool(nb.get("archived", False)) != archived:
                continue
            out.append(nb)
        return out

    def get_notebook_db(self, notebook_id: str) -> tuple[dict[str, Any], Path, NotebookDB]:
        entry = self.get_notebook_entry(notebook_id)
        nb_root = self.resolve_notebook_root(entry)
        if not nb_root.exists():
            raise AppError(
                ErrorCode.NOTEBOOK_NOT_FOUND,
                f"Notebook 目录不存在: {entry['root_path']}",
                status_code=404,
                details={"notebook_id": notebook_id},
            )
        db = self._get_db_for_root(nb_root)
        if not db.db_path.exists():
            db.initialize()
        return entry, nb_root, db

    def list_notebooks(
        self,
        *,
        q: str = "",
        tag: str = "",
        archived: bool = False,
    ) -> list[dict[str, Any]]:
        registry = self._read_registry()
        q_lower = q.strip().lower()
        tag_clean = tag.strip()
        items: list[dict[str, Any]] = []

        for nb in registry.get("notebooks", []):
            if bool(nb.get("archived", False)) != archived:
                continue
            if tag_clean and tag_clean not in (nb.get("tags") or []):
                continue
            if q_lower:
                haystack = " ".join(
                    [nb.get("title", ""), nb.get("description", ""), " ".join(nb.get("tags") or [])]
                ).lower()
                if q_lower not in haystack:
                    continue
            items.append(self._enrich_notebook_card(nb))

        # Keep pinned first, then newest updated_at first
        items.sort(key=lambda x: x["updated_at"], reverse=True)
        items.sort(key=lambda x: not x["pinned"])
        return items

    def _enrich_notebook_card(self, nb: dict[str, Any]) -> dict[str, Any]:
        nb_root = self.resolve_notebook_root(nb)
        if not nb_root.exists():
            stats = {"source_count": 0, "note_count": 0, "studio_count": 0}
        else:
            resolved = nb_root.resolve()
            with self._lock:
                cached_db = self._db_cache.get(resolved)
            stats = (
                cached_db.get_stats()
                if cached_db is not None
                else NotebookDB.read_stats_readonly(resolved)
            )
        return {
            "id": nb["id"],
            "title": nb["title"],
            "description": nb.get("description", ""),
            "icon": nb.get("icon", "book-open"),
            "accent_color": nb.get("accent_color", "#47728A"),
            "cover_image": nb.get("cover_image"),
            "tags": list(nb.get("tags") or []),
            "pinned": bool(nb.get("pinned", False)),
            "archived": bool(nb.get("archived", False)),
            "storage_mode": nb.get("storage_mode", "managed"),
            "root_path": nb["root_path"],
            "stats": stats,
            "created_at": nb["created_at"],
            "updated_at": nb["updated_at"],
        }

    def create_notebook(
        self,
        *,
        title: str,
        description: str = "",
        icon: str = "book-open",
        accent_color: str = "#47728A",
        cover_image: str | None = None,
        tags: list[str] | None = None,
        mount_path: str | None = None,
    ) -> tuple[dict[str, Any], Path, NotebookDB]:
        cleaned_title = title.strip()
        if not cleaned_title:
            raise AppError(ErrorCode.VALIDATION_ERROR, "Notebook 标题不能为空", status_code=400)
        cover_image = _sanitize_cover_image(cover_image)

        with self._lock:
            registry = self._read_registry()
            existing_nbs = registry.get("notebooks", [])

            for existing in existing_nbs:
                if existing["title"].strip().lower() == cleaned_title.lower():
                    raise AppError(
                        ErrorCode.NOTEBOOK_ALREADY_EXISTS,
                        f"已存在同名 Notebook: {cleaned_title}",
                        status_code=409,
                        details={"title": cleaned_title},
                    )

            nb_id = generate_id("nb")
            now = utc_now_iso()

            if mount_path:
                mount_dir = Path(mount_path).expanduser().resolve()
                if not mount_dir.exists() or not mount_dir.is_dir():
                    raise AppError(
                        ErrorCode.VALIDATION_ERROR,
                        f"挂载目录不存在或不是文件夹: {mount_path}",
                        status_code=400,
                        details={"mount_path": mount_path},
                    )
                for existing in existing_nbs:
                    if self.resolve_notebook_root(existing) == mount_dir:
                        raise AppError(
                            ErrorCode.NOTEBOOK_ALREADY_EXISTS,
                            f"该本地目录已挂载为 Notebook: {existing['title']}",
                            status_code=409,
                            details={"mount_path": mount_dir.as_posix()},
                        )
                storage_mode = "mounted"
                root_path_str = mount_dir.as_posix()
                nb_root = mount_dir
            else:
                storage_mode = "managed"
                root_path_str = f"notebooks/{nb_id}"
                nb_root = (self.workspace_root / root_path_str).resolve()
                for sub in (
                    "sources",
                    "notes",
                    "studio/reports",
                    "studio/decks",
                    "studio/cards",
                ):
                    (nb_root / sub).mkdir(parents=True, exist_ok=True)

            # Initialize .notebook metadata & cache dirs
            (nb_root / ".notebook" / "cache" / "vision_pages").mkdir(parents=True, exist_ok=True)
            (nb_root / ".notebook" / "cache" / "exports_tmp").mkdir(parents=True, exist_ok=True)
            atomic_write_json(
                nb_root / ".notebook" / "meta.json",
                {
                    "notebook_id": nb_id,
                    "schema_version": 1,
                    "last_opened_at": now,
                },
            )

            db = self._get_db_for_root(nb_root)
            db.initialize()

            entry = {
                "id": nb_id,
                "title": cleaned_title,
                "description": description,
                "icon": icon,
                "accent_color": accent_color,
                "cover_image": cover_image,
                "tags": list(tags or []),
                "pinned": False,
                "archived": False,
                "storage_mode": storage_mode,
                "root_path": root_path_str,
                "created_at": now,
                "updated_at": now,
            }
            existing_nbs.append(entry)
            registry["notebooks"] = existing_nbs
            self._write_registry(registry)

        return self._enrich_notebook_card(entry), nb_root, db

    def get_notebook_detail(self, notebook_id: str) -> dict[str, Any]:
        entry, nb_root, db = self.get_notebook_db(notebook_id)
        settings = self.get_settings_raw()
        limit = int(settings["grounding_defaults"].get("zero_loss_token_limit", 48000))
        scope = db.get_scope_summary(zero_loss_token_limit=limit)

        # Refresh last_opened_at in meta.json (throttled and non-fsynced so read GETs never block)
        now_mono = time.monotonic()
        meta_path = nb_root / ".notebook" / "meta.json"
        last_ts = self._last_opened_write_ts.get(notebook_id, 0.0)
        if not meta_path.exists() or (now_mono - last_ts) >= _LAST_OPENED_THROTTLE_SEC:
            self._last_opened_write_ts[notebook_id] = now_mono
            atomic_write_json(
                meta_path,
                {
                    "notebook_id": notebook_id,
                    "schema_version": 1,
                    "last_opened_at": utc_now_iso(),
                },
                sync=False,
            )

        card = self._enrich_notebook_card(entry)
        card["selected_source_ids"] = scope["selected_source_ids"]
        card["scope_token_estimate"] = {
            "total_tokens": scope["total_tokens"],
            "recommended_mode": scope["recommended_mode"],
        }
        return card

    def update_notebook(self, notebook_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            registry = self._read_registry()
            notebooks = registry.get("notebooks", [])
            target = next((n for n in notebooks if n["id"] == notebook_id), None)
            if target is None:
                raise AppError(
                    ErrorCode.NOTEBOOK_NOT_FOUND,
                    f"未找到 Notebook: {notebook_id}",
                    status_code=404,
                    details={"notebook_id": notebook_id},
                )

            if "title" in patch and patch["title"] is not None:
                new_title = str(patch["title"]).strip()
                if not new_title:
                    raise AppError(ErrorCode.VALIDATION_ERROR, "Notebook 标题不能为空", status_code=400)
                for other in notebooks:
                    if other["id"] != notebook_id and other["title"].strip().lower() == new_title.lower():
                        raise AppError(
                            ErrorCode.NOTEBOOK_ALREADY_EXISTS,
                            f"已存在同名 Notebook: {new_title}",
                            status_code=409,
                        )
                target["title"] = new_title

            for field in ("description", "icon", "accent_color", "tags", "pinned", "archived"):
                if field in patch and patch[field] is not None:
                    target[field] = patch[field]
            if "cover_image" in patch:
                target["cover_image"] = _sanitize_cover_image(patch["cover_image"])

            target["updated_at"] = utc_now_iso()
            self._write_registry(registry)
        return self._enrich_notebook_card(target)

    def touch_notebook(self, notebook_id: str) -> None:
        with self._lock:
            registry = self._read_registry()
            for nb in registry.get("notebooks", []):
                if nb["id"] == notebook_id:
                    nb["updated_at"] = utc_now_iso()
                    self._write_registry(registry)
                    return

    def delete_notebook(self, notebook_id: str, *, delete_files: bool = False) -> dict[str, Any]:
        with self._lock:
            registry = self._read_registry()
            notebooks = registry.get("notebooks", [])
            target = next((n for n in notebooks if n["id"] == notebook_id), None)
            if target is None:
                raise AppError(
                    ErrorCode.NOTEBOOK_NOT_FOUND,
                    f"未找到 Notebook: {notebook_id}",
                    status_code=404,
                    details={"notebook_id": notebook_id},
                )

            registry["notebooks"] = [n for n in notebooks if n["id"] != notebook_id]
            self._write_registry(registry)
            self._last_opened_write_ts.pop(notebook_id, None)

        files_deleted = False
        nb_root = self.resolve_notebook_root(target)
        # Always close pooled SQLite connections before removing or trashing directory on Windows
        self.close_notebook_db(nb_root)
        if delete_files and target.get("storage_mode") == "managed":
            files_deleted = safe_delete_path(nb_root, permanent=False)

        return {
            "id": notebook_id,
            "deleted": True,
            "files_deleted": files_deleted,
        }
