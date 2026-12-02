import os
import unittest
from unittest.mock import patch

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage

from core.agent import TASK_PRESETS, get_agent_chain
from core.memory import translate_streamlit_history, trim_history


class TestMemory(unittest.TestCase):
    def test_trim_history_respects_message_and_char_limits(self):
        msgs = [{"role": "user", "content": f"msg-{i}-" + ("x" * 100)} for i in range(10)]
        trimmed_count = trim_history(msgs, max_messages=3, max_chars=10000)
        self.assertEqual(len(trimmed_count), 3)
        self.assertTrue(trimmed_count[0]["content"].startswith("msg-7-"))

        trimmed_chars = trim_history(msgs, max_messages=10, max_chars=250)
        self.assertEqual(len(trimmed_chars), 2)
        self.assertTrue(trimmed_chars[-1]["content"].startswith("msg-9-"))

    def test_trim_history_handles_empty_and_zero_limits(self):
        msgs = [{"role": "user", "content": "hello"}]
        self.assertEqual(trim_history([], max_messages=10, max_chars=1000), [])
        self.assertEqual(trim_history(msgs, max_messages=0, max_chars=1000), [])
        self.assertEqual(trim_history(msgs, max_messages=10, max_chars=0), [])

    def test_translate_streamlit_history_handles_all_roles(self):
        translated = translate_streamlit_history([
            {"role": "system", "content": "sys"},
            {"role": "user", "content": "hi"},
            {"role": "human", "content": "hi2"},
            {"role": "assistant", "content": "hello"},
            {"role": "ai", "content": "hello2"},
            {"role": "tool", "content": "result"},
            {"role": "unknown", "content": ""},
        ])
        self.assertEqual(len(translated), 6)
        self.assertIsInstance(translated[0], SystemMessage)
        self.assertIsInstance(translated[1], HumanMessage)
        self.assertIsInstance(translated[2], HumanMessage)
        self.assertIsInstance(translated[3], AIMessage)
        self.assertIsInstance(translated[4], AIMessage)
        self.assertIsInstance(translated[5], HumanMessage)
        self.assertIn("[tool]: result", translated[5].content)


class TestAgent(unittest.TestCase):
    def test_task_presets_present(self):
        for name in ("General Assistant", "Code Generation", "Code Review & Debug", "Refactor & Optimize", "Explain & Teach"):
            self.assertIn(name, TASK_PRESETS)
            self.assertTrue(len(TASK_PRESETS[name]) > 10)

    def test_get_agent_chain_requires_api_key(self):
        get_agent_chain.cache_clear()
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(ValueError):
                get_agent_chain(model="gemini-2.5-pro", temperature=0.2, system_instruction="test")

    def test_get_agent_chain_allows_braces_in_system_instruction(self):
        get_agent_chain.cache_clear()
        with patch.dict(os.environ, {"GOOGLE_API_KEY": "test-key"}, clear=False):
            chain = get_agent_chain(
                model="gemini-2.5-pro",
                temperature=0.2,
                system_instruction="Return JSON like {\"status\": \"ok\"}.",
            )
            prompt = chain.first
            formatted = prompt.format_messages(chat_history=[], input="hello")
            self.assertEqual(formatted[0].content, 'Return JSON like {"status": "ok"}.')


if __name__ == "__main__":
    unittest.main()
