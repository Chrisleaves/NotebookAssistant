"""Token-budget router deciding between Zero-Loss direct injection and Tree-Hybrid retrieval."""

from __future__ import annotations


def choose_grounding_mode(total_tokens: int, zero_loss_token_limit: int = 48000) -> str:
    if total_tokens <= zero_loss_token_limit:
        return "zero_loss"
    return "tree_hybrid"
