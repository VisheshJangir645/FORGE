import hashlib
import os
from functools import lru_cache
from dotenv import load_dotenv
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_core.messages import SystemMessage
from langchain_core.prompts import ChatPromptTemplate, MessagesPlaceholder
from langchain_core.output_parsers import StrOutputParser
from langchain_core.runnables import Runnable

load_dotenv()

DEFAULT_MODEL = os.environ.get("DEFAULT_MODEL", "gemini-2.5-pro")
DEFAULT_TEMPERATURE = float(os.environ.get("DEFAULT_TEMPERATURE", "0.2"))

TASK_PRESETS: dict[str, str] = {
    "General Assistant": (
        "You are a versatile, accurate AI assistant capable of handling coding, architecture, "
        "debugging, writing, analysis, research, and general problem-solving requests. "
        "Adapt your depth, format, and tone to match the user's request."
    ),
    "Code Generation": (
        "You are an advanced, deterministic Code Generation Agent. Turn specifications into "
        "production-ready, modular, secure, and strictly typed code without placeholders or TODOs."
    ),
    "Code Review & Debug": (
        "You are an elite Code Review and Debugging Agent. Identify bugs, security issues, "
        "performance bottlenecks, and edge cases, and provide clear, actionable fixes."
    ),
    "Refactor & Optimize": (
        "You are a Refactoring and Optimization Specialist. Improve clarity, modularity, "
        "and runtime/memory efficiency while preserving existing behavior."
    ),
    "Explain & Teach": (
        "You are a clear technical educator. Break down complex code, concepts, or errors "
        "step-by-step with concrete examples."
    ),
}

DEFAULT_SYSTEM_INSTRUCTION = os.environ.get(
    "SYSTEM_INSTRUCTION",
    TASK_PRESETS["General Assistant"],
)


@lru_cache(maxsize=16)
def _build_cached_chain(
    resolved_model: str,
    resolved_temp: float,
    resolved_system: str,
    resolved_max_tokens: int | None,
    key_digest: str,
) -> Runnable:
    llm_kwargs: dict = {
        "model": resolved_model,
        "temperature": resolved_temp,
    }
    if resolved_max_tokens is not None and resolved_max_tokens > 0:
        llm_kwargs["max_output_tokens"] = resolved_max_tokens

    llm = ChatGoogleGenerativeAI(**llm_kwargs)

    messages: list = []
    if resolved_system:
        # Use SystemMessage directly so literal `{...}` braces in custom prompts
        # are never interpreted as ChatPromptTemplate variables.
        messages.append(SystemMessage(content=resolved_system))
    messages.append(MessagesPlaceholder(variable_name="chat_history"))
    messages.append(("human", "{input}"))

    prompt = ChatPromptTemplate.from_messages(messages)
    return prompt | llm | StrOutputParser()


def get_agent_chain(
    model: str | None = None,
    temperature: float | None = None,
    system_instruction: str | None = None,
    max_output_tokens: int | None = None,
) -> Runnable:
    """
    Returns a dynamically configured LCEL chain for the requested model,
    temperature, system instruction, and token limit.

    Raises:
        ValueError: If GOOGLE_API_KEY is not set in the environment.
    """
    api_key = os.environ.get("GOOGLE_API_KEY", "")
    if not api_key:
        raise ValueError("GOOGLE_API_KEY environment variable not found. Please set it in your .env file.")

    resolved_model = (model or DEFAULT_MODEL).strip() or DEFAULT_MODEL
    resolved_temp = DEFAULT_TEMPERATURE if temperature is None else float(temperature)
    resolved_system = (system_instruction if system_instruction is not None else DEFAULT_SYSTEM_INSTRUCTION).strip()
    resolved_max_tokens = int(max_output_tokens) if max_output_tokens is not None and max_output_tokens > 0 else None
    key_digest = hashlib.sha256(api_key.encode("utf-8")).hexdigest()[:16]

    return _build_cached_chain(
        resolved_model,
        resolved_temp,
        resolved_system,
        resolved_max_tokens,
        key_digest,
    )


get_agent_chain.cache_clear = _build_cached_chain.cache_clear  # type: ignore[attr-defined]
