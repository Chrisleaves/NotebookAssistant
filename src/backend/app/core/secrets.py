"""Secure LLM API key storage via Windows Credential Manager (keyring)."""

from __future__ import annotations

import logging
import threading
from typing import Protocol

import keyring
from keyring.errors import PasswordDeleteError

logger = logging.getLogger(__name__)

SERVICE_NAME = "NotebookAssistant.LLMProviders"


def mask_api_key(api_key: str) -> str:
    """Return a masked representation keeping only common prefix (sk-/tp-/ttp-) and last 4 chars."""
    key = api_key.strip()
    if not key:
        return ""
    if len(key) <= 4:
        return "****"
    tail = key[-4:]
    for prefix in ("sk-", "ttp-", "tp-"):
        if key.startswith(prefix) and len(key) >= len(prefix) + 5:
            return f"{prefix}****{tail}"
    return f"****{tail}"


class SecretStore(Protocol):
    def set_provider_key(self, provider_id: str, api_key: str) -> str: ...
    def get_provider_key(self, provider_id: str) -> str | None: ...
    def delete_provider_key(self, provider_id: str) -> None: ...
    def has_provider_key(self, provider_id: str) -> bool: ...


class KeyringSecretStore:
    """Production & development secret store backed by OS Credential Manager with thread-safe write-through cache."""

    def __init__(self, service_name: str = SERVICE_NAME) -> None:
        self._service_name = service_name
        self._lock = threading.RLock()
        self._cache: dict[str, str | None] = {}

    @staticmethod
    def _username(provider_id: str) -> str:
        return f"provider:{provider_id}"

    def invalidate_cache(self, provider_id: str | None = None) -> None:
        """Clear cached secret for a single provider or all providers."""
        with self._lock:
            if provider_id is None:
                self._cache.clear()
            else:
                self._cache.pop(provider_id, None)

    def set_provider_key(self, provider_id: str, api_key: str) -> str:
        cleaned = api_key.strip()
        keyring.set_password(self._service_name, self._username(provider_id), cleaned)
        with self._lock:
            self._cache[provider_id] = cleaned or None
        return mask_api_key(cleaned)

    def get_provider_key(self, provider_id: str) -> str | None:
        with self._lock:
            if provider_id in self._cache:
                return self._cache[provider_id]
        val = keyring.get_password(self._service_name, self._username(provider_id))
        normalized = val.strip() if val else None
        normalized = normalized or None
        with self._lock:
            self._cache[provider_id] = normalized
        return normalized

    def delete_provider_key(self, provider_id: str) -> None:
        try:
            keyring.delete_password(self._service_name, self._username(provider_id))
        except PasswordDeleteError:
            pass
        with self._lock:
            self._cache[provider_id] = None

    def has_provider_key(self, provider_id: str) -> bool:
        return bool(self.get_provider_key(provider_id))


class MemorySecretStore:
    """In-memory secret store used strictly when NOTEBOOK_TEST_MODE=1 during pytest."""

    def __init__(self) -> None:
        self._secrets: dict[str, str] = {}

    def set_provider_key(self, provider_id: str, api_key: str) -> str:
        cleaned = api_key.strip()
        self._secrets[provider_id] = cleaned
        return mask_api_key(cleaned)

    def get_provider_key(self, provider_id: str) -> str | None:
        return self._secrets.get(provider_id)

    def delete_provider_key(self, provider_id: str) -> None:
        self._secrets.pop(provider_id, None)

    def has_provider_key(self, provider_id: str) -> bool:
        return bool(self._secrets.get(provider_id))


def create_secret_store(*, test_mode: bool = False) -> SecretStore:
    if test_mode:
        return MemorySecretStore()
    return KeyringSecretStore()
