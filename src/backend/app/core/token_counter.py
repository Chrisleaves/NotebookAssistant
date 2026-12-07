"""Mixed CJK/English token counting and USD cost estimation."""

from __future__ import annotations

import math
from functools import lru_cache
from typing import Any

# Approximate USD per 1M tokens (input_per_1m, output_per_1m)
DEFAULT_MODEL_PRICING: dict[str, tuple[float, float]] = {
    "deepseek-chat": (0.27, 1.10),
    "deepseek-reasoner": (0.55, 2.19),
    "mimo-v2.6-pro": (0.20, 0.60),
    "mimo-v2.6-flash": (0.08, 0.24),
    "mimo-v2.6-pro-ultraspeed": (0.30, 0.90),
    "mimo-v2-flash": (0.10, 0.30),
    "gpt-5": (1.25, 10.00),
    "gpt-5-mini": (0.25, 2.00),
    "gpt-5-nano": (0.05, 0.40),
    "gpt-4o": (2.50, 10.00),
    "gpt-4.1": (2.00, 8.00),
    "o3-mini": (1.10, 4.40),
    "text-embedding-3-small": (0.02, 0.0),
    "text-embedding-3-large": (0.13, 0.0),
    "text-embedding-ada-002": (0.10, 0.0),
    "bge-m3": (0.02, 0.0),
    "BAAI/bge-m3": (0.02, 0.0),
    "BAAI/bge-large-zh-v1.5": (0.02, 0.0),
    "embedding-3": (0.07, 0.0),
}


@lru_cache(maxsize=1)
def _get_tiktoken_encoder() -> Any | None:
    try:
        import tiktoken

        return tiktoken.get_encoding("cl100k_base")
    except Exception:
        return None


def _heuristic_token_count(text: str) -> int:
    if not text:
        return 0
    cjk_chars = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff" or "\u3000" <= ch <= "\u303f")
    other_chars = len(text) - cjk_chars
    # CJK averages ~1.5 chars per token in cl100k_base, ASCII/Latin ~4 chars per token
    est = (cjk_chars / 1.4) + (other_chars / 3.8)
    return max(1, int(math.ceil(est)))


def count_tokens(text: str) -> int:
    if not text:
        return 0
    enc = _get_tiktoken_encoder()
    if enc is not None:
        try:
            return len(enc.encode(text, disallowed_special=()))
        except Exception:
            pass
    return _heuristic_token_count(text)


def estimate_cost_usd(
    model_id: str,
    prompt_tokens: int,
    completion_tokens: int,
    pricing_overrides: dict[str, dict[str, float]] | None = None,
) -> float:
    input_rate = 0.50
    output_rate = 1.50

    if pricing_overrides and model_id in pricing_overrides:
        entry = pricing_overrides[model_id]
        input_rate = float(entry.get("input_per_1m", input_rate))
        output_rate = float(entry.get("output_per_1m", output_rate))
    elif model_id in DEFAULT_MODEL_PRICING:
        input_rate, output_rate = DEFAULT_MODEL_PRICING[model_id]

    cost = (prompt_tokens * input_rate + completion_tokens * output_rate) / 1_000_000.0
    return round(cost, 6)
