import os
from typing import List, Dict, Any
from langchain_core.messages import HumanMessage, AIMessage, SystemMessage, BaseMessage


def trim_history(
    messages: List[Dict[str, Any]],
    max_messages: int | None = None,
    max_chars: int | None = None,
) -> List[Dict[str, Any]]:
    """
    Dynamically trims conversation history to fit within message-count and
    character-budget limits, keeping the most recent exchanges.
    """
    if max_messages is None:
        max_messages = int(os.environ.get("MAX_HISTORY_MESSAGES", "40"))
    if max_chars is None:
        max_chars = int(os.environ.get("MAX_HISTORY_CHARS", "48000"))

    if max_messages <= 0 or max_chars <= 0 or not messages:
        return []

    recent = messages[-max_messages:]
    selected: List[Dict[str, Any]] = []
    total_chars = 0

    for msg in reversed(recent):
        content = str(msg.get("content", ""))
        msg_len = len(content)
        if selected and total_chars + msg_len > max_chars:
            break
        selected.append(msg)
        total_chars += msg_len

    selected.reverse()
    return selected


def translate_streamlit_history(messages: List[Dict[str, Any]]) -> List[BaseMessage]:
    """
    Translates chat message dictionaries into LangChain BaseMessage objects.
    Supports user, assistant, system, and falls back to HumanMessage for custom roles.
    """
    langchain_messages: List[BaseMessage] = []

    for msg in messages:
        role = str(msg.get("role", "")).lower()
        content = msg.get("content", "")

        if role == "user" or role == "human":
            langchain_messages.append(HumanMessage(content=content))
        elif role == "assistant" or role == "ai":
            langchain_messages.append(AIMessage(content=content))
        elif role == "system":
            langchain_messages.append(SystemMessage(content=content))
        elif content:
            langchain_messages.append(HumanMessage(content=f"[{role or 'context'}]: {content}"))

    return langchain_messages
