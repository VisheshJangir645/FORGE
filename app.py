import os
import streamlit as st
from dotenv import load_dotenv

load_dotenv()

APP_TITLE = os.environ.get("APP_TITLE", "FORGE")
APP_ICON = os.environ.get("APP_ICON", "⚡")

st.set_page_config(
    page_title=APP_TITLE,
    page_icon=APP_ICON,
    layout="wide",
    initial_sidebar_state="expanded"
)

st.markdown("""
<style>
    .stApp {
        background-color: #090b0c;
        color: #e9edeb;
    }
    .stSidebar {
        background-color: #0c0e0f;
        border-right: 1px solid #303131;
    }
    h1, h2, h3 {
        color: #d7ff38 !important;
        letter-spacing: -0.02em;
    }
    .stChatMessage {
        background-color: #141516 !important;
        border-radius: 10px;
        padding: 15px;
        border: 1px solid #303131;
        margin-bottom: 10px;
    }
    .stButton > button {
        border-color: #303131;
        color: #e9edeb;
    }
    .stButton > button:hover {
        border-color: #d7ff38;
        color: #d7ff38;
    }
</style>
""", unsafe_allow_html=True)

if not os.environ.get("GOOGLE_API_KEY"):
    st.error("GOOGLE_API_KEY is missing from the environment. Please add it to your .env file and restart the application.")
    st.stop()

from core.agent import (
    DEFAULT_MODEL,
    DEFAULT_TEMPERATURE,
    TASK_PRESETS,
    get_agent_chain,
)
from core.memory import translate_streamlit_history, trim_history

DEFAULT_MODELS = [
    m.strip()
    for m in os.environ.get("AVAILABLE_MODELS", f"{DEFAULT_MODEL},gemini-2.5-flash,gemini-2.0-flash").split(",")
    if m.strip()
]

# Sidebar Controls (all dynamic, zero hardcoded model/prompt/limits)
with st.sidebar:
    st.title(f"{APP_ICON} {APP_TITLE}")
    st.markdown("---")

    preset_names = list(TASK_PRESETS.keys()) + ["Custom"]
    selected_preset = st.selectbox("Task Mode", preset_names, index=0)

    if selected_preset == "Custom":
        system_prompt = st.text_area(
            "Custom System Instruction",
            value=TASK_PRESETS["General Assistant"],
            height=130,
            key="system_prompt_custom",
        )
    else:
        system_prompt = st.text_area(
            "System Instruction",
            value=TASK_PRESETS[selected_preset],
            height=130,
            key=f"system_prompt_{selected_preset}",
        )

    model_choice = st.selectbox("Model", DEFAULT_MODELS + ["Custom..."], index=0)
    if model_choice == "Custom...":
        active_model = st.text_input("Custom Model ID", value=DEFAULT_MODEL)
    else:
        active_model = model_choice

    temperature = st.slider("Temperature", min_value=0.0, max_value=2.0, value=DEFAULT_TEMPERATURE, step=0.05)
    max_history_msgs = st.number_input(
        "Max History Messages",
        min_value=2,
        max_value=200,
        value=int(os.environ.get("MAX_HISTORY_MESSAGES", "40")),
        step=2,
    )
    max_history_chars = st.number_input(
        "Max History Characters",
        min_value=2000,
        max_value=500000,
        value=int(os.environ.get("MAX_HISTORY_CHARS", "48000")),
        step=2000,
    )

    if st.button("Clear Conversation Memory", use_container_width=True):
        st.session_state["messages"] = []
        st.success("Memory wiped successfully.")

chain = get_agent_chain(
    model=active_model,
    temperature=temperature,
    system_instruction=system_prompt,
)

if "messages" not in st.session_state:
    st.session_state.messages = []

st.title(APP_TITLE)
st.markdown(f"Active engine: `{active_model}` | Mode: **{selected_preset}**")

for msg in st.session_state.messages:
    with st.chat_message(msg["role"]):
        st.markdown(msg["content"])

user_input = st.chat_input("Ask anything — code, debugging, refactoring, architecture, or general tasks...")

if user_input:
    with st.chat_message("user"):
        st.markdown(user_input)

    history_messages = trim_history(
        st.session_state.messages,
        max_messages=int(max_history_msgs),
        max_chars=int(max_history_chars),
    )
    langchain_history = translate_streamlit_history(history_messages)

    with st.chat_message("assistant"):
        try:
            response = st.write_stream(
                chain.stream({
                    "chat_history": langchain_history,
                    "input": user_input
                })
            )
            st.session_state.messages.append({"role": "user", "content": user_input})
            st.session_state.messages.append({"role": "assistant", "content": response})
        except Exception as e:
            st.error(f"Execution Error: {str(e)}")
