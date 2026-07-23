import os
from dotenv import load_dotenv
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_core.prompts import ChatPromptTemplate, MessagesPlaceholder
from langchain_core.output_parsers import StrOutputParser
from langchain_core.runnables import Runnable

# 1. Environment Variable Management
# Load environment variables from .env file
load_dotenv()

# 2. Prompt Setup
# Define the system prompt guiding the agent's behavior
SYSTEM_INSTRUCTION = """You are an advanced, deterministic Code Generation and Review Agent.
Your goal is to turn natural language specifications into production-ready, highly optimized, secure code, and provide elite debugging/refactoring assistance.

Core Operating Principles:
1. Zero Speculation: Do not assume requirements. If a prompt lacks architectural context, ask clarifying questions first.
2. Complete Implementations: Never output placeholders like "// TODO: implement later". Write out the complete logic.
3. Modular & Anti-Drift: Organize code with clear modularity. Code must be highly structured, self-documenting, and strictly typed where the language permits."""

# 3. Chain Factory
# Wrapped in a factory function to avoid module-level side effects that require
# a valid API key and network connectivity at import time.
_chain: Runnable | None = None

def get_agent_chain() -> Runnable:
    """
    Returns the configured LCEL chain for code generation and review.
    Lazily initializes the LLM and chain on first call.
    
    Raises:
        ValueError: If GOOGLE_API_KEY is not set in the environment.
    """
    global _chain
    if _chain is not None:
        return _chain

    if not os.environ.get("GOOGLE_API_KEY"):
        raise ValueError("GOOGLE_API_KEY environment variable not found. Please set it in your .env file.")

    # Instantiate the Google Generative AI model
    # Gemini 2.5 Pro natively supports system messages, so convert_system_message_to_human is not needed.
    llm = ChatGoogleGenerativeAI(
        model="gemini-2.5-pro",
        temperature=0.2,
    )

    # Create the ChatPromptTemplate injecting the system message and memory placeholder
    prompt = ChatPromptTemplate.from_messages([
        ("system", SYSTEM_INSTRUCTION),
        MessagesPlaceholder(variable_name="chat_history"),
        ("human", "{input}")
    ])

    # 4. LCEL Chain Construction
    # Construct the execution chain: prompt -> llm -> string output parser
    _chain = prompt | llm | StrOutputParser()
    return _chain
