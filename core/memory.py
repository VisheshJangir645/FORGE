from typing import List, Dict, Any
from langchain_core.messages import HumanMessage, AIMessage, SystemMessage, BaseMessage

def translate_streamlit_history(messages: List[Dict[str, Any]]) -> List[BaseMessage]:
    """
    Translates Streamlit's session_state message format into LangChain's native BaseMessage objects.
    
    Args:
        messages: A list of dictionaries, typically structured as {"role": "user"|"assistant", "content": "..."}
        
    Returns:
        A list of LangChain BaseMessage objects (HumanMessage, AIMessage).
    """
    langchain_messages: List[BaseMessage] = []
    
    for msg in messages:
        role = msg.get("role")
        content = msg.get("content", "")
        
        if role == "user":
            langchain_messages.append(HumanMessage(content=content))
        elif role == "assistant":
            langchain_messages.append(AIMessage(content=content))
        elif role == "system":
            langchain_messages.append(SystemMessage(content=content))
        else:
            # Fallback for unexpected roles; log or handle as needed
            pass
            
    return langchain_messages
