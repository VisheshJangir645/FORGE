import os
import streamlit as st
from dotenv import load_dotenv

# Ensure we load env variables before anything else
load_dotenv()

# We can safely import core components since agent.py will load dotenv as well,
# but if agent.py raises an error on import due to missing GOOGLE_API_KEY, 
# we need to catch it or handle it gracefully. 
# However, agent.py currently raises ValueError on module load.
# To handle this gracefully in Streamlit as requested:
# "If the Google API key is missing from the environment, use st.warning or st.error to notify the user and halt processing gracefully."
# We should check the key *before* importing agent, or wrap the import in a try-except block.

# Configure Streamlit page
st.set_page_config(
    page_title="Antigravity Code Terminal",
    page_icon="⚡",
    layout="wide",
    initial_sidebar_state="expanded"
)

# Custom Markdown Styling for "Zero-Gravity Code Terminal"
st.markdown("""
<style>
    /* Sleek terminal-like styling */
    .stApp {
        background-color: #0d1117;
        color: #c9d1d9;
    }
    .stSidebar {
        background-color: #161b22;
    }
    h1, h2, h3 {
        color: #58a6ff !important;
        font-family: 'Courier New', Courier, monospace;
    }
    .stChatMessage {
        background-color: #1c2128 !important;
        border-radius: 10px;
        padding: 15px;
        border: 1px solid #30363d;
        margin-bottom: 10px;
    }
</style>
""", unsafe_allow_html=True)

# 1. Configuration & Key Check
if not os.environ.get("GOOGLE_API_KEY"):
    st.error("🚨 GOOGLE_API_KEY is missing from the environment. Please add it to your .env file and restart the application.")
    st.stop()

# Safe to import core components now that we've checked the API key
from core.agent import get_agent_chain
from core.memory import translate_streamlit_history

# Initialize the LLM chain
chain = get_agent_chain()

# 2. Sidebar Conversation Controls
with st.sidebar:
    st.title("⚡ Antigravity Terminal")
    st.markdown("---")
    st.markdown("**Status:** Online")
    st.markdown("**Engine:** Gemini 1.5 Pro")
    
    if st.button("🧹 Clear Conversation Memory", use_container_width=True):
        if "messages" in st.session_state:
            del st.session_state["messages"]
        st.success("Memory wiped successfully.")

# 3. Memory Initialization
if "messages" not in st.session_state:
    st.session_state.messages = []

# Main Title
st.title("💻 Zero-Gravity Code Terminal")
st.markdown("Welcome to your local, zero-dependency AI code assistant. Enter your specification below.")

# 4. Chat Rendering Loop
for msg in st.session_state.messages:
    with st.chat_message(msg["role"]):
        st.markdown(msg["content"])

# 5. Execution Loop
user_input = st.chat_input("Enter natural language specification or review request...")

if user_input:
    # Append and render user message
    st.session_state.messages.append({"role": "user", "content": user_input})
    with st.chat_message("user"):
        st.markdown(user_input)

    # Translate history for LangChain
    # We slice out the last message because it's the current user_input, 
    # but wait, the LCEL chain template uses MessagesPlaceholder(variable_name="chat_history")
    # AND ("human", "{input}"). We must exclude the latest user message from the history block.
    history_messages = st.session_state.messages[:-1]

    # Truncate history to prevent exceeding token limits.
    # Keep the most recent MAX_HISTORY_MESSAGES messages (default: 40, i.e. ~20 exchanges).
    MAX_HISTORY_MESSAGES = 40
    if len(history_messages) > MAX_HISTORY_MESSAGES:
        history_messages = history_messages[-MAX_HISTORY_MESSAGES:]

    langchain_history = translate_streamlit_history(history_messages)

    # Invoke chain and render AI response
    with st.chat_message("assistant"):
        with st.spinner("Compiling logic..."):
            try:
                # Execute the chain
                response = chain.invoke({
                    "chat_history": langchain_history,
                    "input": user_input
                })
                
                st.markdown(response)
                # Append assistant response to memory
                st.session_state.messages.append({"role": "assistant", "content": response})
                
            except Exception as e:
                st.error(f"Execution Error: {str(e)}")
