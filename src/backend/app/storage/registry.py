"""Global workspace registry (.app/registry.json) and settings (.app/settings.json) manager."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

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


class WorkspaceManager:
    """Manages <WorkspaceRoot>/.app/ files and per-notebook directory lifecycle."""

    def __init__(self, workspace_root: Path, secret_store: SecretStore) -> None:
        self.workspace_root = workspace_root.resolve()
        self.secret_store = secret_store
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

        if not self.settings_path.exists():
            atomic_write_json(
                self.settings_path,
                {
                    "schema_version": 1,
                    "workspace_root": _display_workspace_path(self.workspace_root),
                    "theme": "system",
                    "grounding_defaults": copy.deepcopy(DEFAULT_GROUNDING),
                    "model_slots": copy.deepcopy(DEFAULT_MODEL_SLOTS),
                    "providers": copy.deepcopy(BUILTIN_PROVIDERS),
                },
            )

    def _read_json(self, path: Path) -> dict[str, Any]:
        return json.loads(path.read_text(encoding="utf-8"))

    # ------------------------------------------------------------------
    # Settings & Providers
    # ------------------------------------------------------------------
    def get_settings_raw(self) -> dict[str, Any]:
        self.ensure_initialized()
        data = self._read_json(self.settings_path)
        data.setdefault("schema_version", 1)
        data["workspace_root"] = _display_workspace_path(self.workspace_root)
        data.setdefault("theme", "system")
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
            atomic_write_json(self.settings_path, data)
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
            "grounding_defaults": raw["grounding_defaults"],
            "model_slots": raw["model_slots"],
            "providers": providers_view,
        }

    def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        raw = self.get_settings_raw()

        if "workspace_root" in patch and patch["workspace_root"]:
            ws_str = str(patch["workspace_root"]).strip()
            candidate = Path(ws_str)
            if not candidate.is_absolute():
                candidate = (PROJECT_ROOT / candidate).resolve()
            else:
                candidate = candidate.resolve()
            self.workspace_root = candidate
            self.ensure_initialized()
            raw = self.get_settings_raw()
            raw["workspace_root"] = _display_workspace_path(self.workspace_root)

        if "theme" in patch and patch["theme"] is not None:
            raw["theme"] = patch["theme"]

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

        atomic_write_json(self.settings_path, raw)
        return self.get_settings_view()

    def get_provider(self, provider_id: str) -> dict[str, Any] | None:
        raw = self.get_settings_raw()
        for p in raw["providers"]:
            if p["id"] == provider_id:
                return p
        return None

    def update_provider_models(self, provider_id: str, models: list[str]) -> list[str]:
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
        atomic_write_json(self.settings_path, raw)
        return deduped

    def set_provider_secret(self, provider_id: str, api_key: str) -> dict[str, Any]:
        raw = self.get_settings_raw()
        provider = next((p for p in raw["providers"] if p["id"] == provider_id), None)
        if provider is None:
            raise AppError(
                ErrorCode.PROVIDER_NOT_CONFIGURED,
                f"未找到模型厂商配置: {provider_id}",
                status_code=400,
                details={"provider_id": provider_id},
            )
        cleaned = api_key.strip()
        if not cleaned:
            raise AppError(
                ErrorCode.VALIDATION_ERROR,
                "API Key 不能为空",
                status_code=400,
                details={"provider_id": provider_id},
            )
        masked = self.secret_store.set_provider_key(provider_id, cleaned)
        provider["masked_key"] = masked
        atomic_write_json(self.settings_path, raw)
        return {
            "provider_id": provider_id,
            "has_api_key": True,
            "masked_key": masked,
        }

    def delete_provider_secret(self, provider_id: str) -> dict[str, Any]:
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
        atomic_write_json(self.settings_path, raw)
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
        return self._read_json(self.registry_path)

    def _write_registry(self, registry: dict[str, Any]) -> None:
        registry["updated_at"] = utc_now_iso()
        atomic_write_json(self.registry_path, registry)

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
        db = NotebookDB(nb_root)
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

        items.sort(key=lambda x: (not x["pinned"], x["updated_at"]), reverse=False)
        # Keep pinned first, then newest updated_at first
        items.sort(key=lambda x: x["updated_at"], reverse=True)
        items.sort(key=lambda x: not x["pinned"])
        return items

    def _enrich_notebook_card(self, nb: dict[str, Any]) -> dict[str, Any]:
        nb_root = self.resolve_notebook_root(nb)
        stats = NotebookDB(nb_root).get_stats() if nb_root.exists() else {
            "source_count": 0,
            "note_count": 0,
            "studio_count": 0,
        }
        return {
            "id": nb["id"],
            "title": nb["title"],
            "description": nb.get("description", ""),
            "icon": nb.get("icon", "book-open"),
            "accent_color": nb.get("accent_color", "#2563EB"),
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
        accent_color: str = "#2563EB",
        tags: list[str] | None = None,
        mount_path: str | None = None,
    ) -> tuple[dict[str, Any], Path, NotebookDB]:
        cleaned_title = title.strip()
        if not cleaned_title:
            raise AppError(ErrorCode.VALIDATION_ERROR, "Notebook 标题不能为空", status_code=400)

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

        db = NotebookDB(nb_root)
        db.initialize()

        entry = {
            "id": nb_id,
            "title": cleaned_title,
            "description": description,
            "icon": icon,
            "accent_color": accent_color,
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

        # Refresh last_opened_at in meta.json
        meta_path = nb_root / ".notebook" / "meta.json"
        atomic_write_json(
            meta_path,
            {
                "notebook_id": notebook_id,
                "schema_version": 1,
                "last_opened_at": utc_now_iso(),
            },
        )

        card = self._enrich_notebook_card(entry)
        card["selected_source_ids"] = scope["selected_source_ids"]
        card["scope_token_estimate"] = {
            "total_tokens": scope["total_tokens"],
            "recommended_mode": scope["recommended_mode"],
        }
        return card

    def update_notebook(self, notebook_id: str, patch: dict[str, Any]) -> dict[str, Any]:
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

        target["updated_at"] = utc_now_iso()
        self._write_registry(registry)
        return self._enrich_notebook_card(target)

    def touch_notebook(self, notebook_id: str) -> None:
        registry = self._read_registry()
        for nb in registry.get("notebooks", []):
            if nb["id"] == notebook_id:
                nb["updated_at"] = utc_now_iso()
                self._write_registry(registry)
                return

    def delete_notebook(self, notebook_id: str, *, delete_files: bool = False) -> dict[str, Any]:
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

        files_deleted = False
        if delete_files and target.get("storage_mode") == "managed":
            nb_root = self.resolve_notebook_root(target)
            files_deleted = safe_delete_path(nb_root, permanent=False)

        return {
            "id": notebook_id,
            "deleted": True,
            "files_deleted": files_deleted,
        }
