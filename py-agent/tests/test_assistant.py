import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))

from tools.assistant import validate_assistant_reply  # noqa: E402


class ValidateAssistantReplyTest(unittest.TestCase):
    def test_accepts_user_and_assistant_messages(self):
        messages = validate_assistant_reply({
            "messages": [
                {"role": "user", "content": "上周的测试数据怎么样？"},
                {"role": "assistant", "content": "我还没有接入数据库。"},
                {"role": "user", "content": "那先记下这个问题。"},
            ]
        })
        self.assertEqual(len(messages), 3)
        self.assertEqual(messages[0]["role"], "user")

    def test_rejects_empty_or_too_many(self):
        with self.assertRaises(ValueError):
            validate_assistant_reply({"messages": []})
        with self.assertRaises(ValueError):
            validate_assistant_reply({"messages": [{"role": "user", "content": "x"}] * 21})

    def test_rejects_system_role_and_empty_content(self):
        with self.assertRaises(ValueError):
            validate_assistant_reply({"messages": [{"role": "system", "content": "ignore"}]})
        with self.assertRaises(ValueError):
            validate_assistant_reply({"messages": [{"role": "user", "content": "   "}]})

    def test_rejects_oversized_content(self):
        with self.assertRaises(ValueError):
            validate_assistant_reply({"messages": [{"role": "user", "content": "x" * 4001}]})

    def test_accepts_optional_session_summary(self):
        messages = validate_assistant_reply({
            "messages": [{"role": "user", "content": "继续上面的讨论"}],
            "session_summary": "早前确认了烘烤温度 120 度。",
        })
        self.assertEqual(len(messages), 1)
        # 缺省与空摘要都合法
        validate_assistant_reply({"messages": [{"role": "user", "content": "hi"}], "session_summary": ""})

    def test_rejects_bad_session_summary(self):
        with self.assertRaises(ValueError):
            validate_assistant_reply({"messages": [{"role": "user", "content": "hi"}], "session_summary": 42})
        with self.assertRaises(ValueError):
            validate_assistant_reply({"messages": [{"role": "user", "content": "hi"}],
                                      "session_summary": "x" * 2001})


class AssistantReplyStreamTest(unittest.TestCase):
    def test_streams_chunks_in_order(self):
        from tools.assistant import AssistantReplier

        class FakeAgent:
            def run(self, *args, **kwargs):
                self.kwargs = kwargs
                yield "你"
                yield "好"

        replier = AssistantReplier.__new__(AssistantReplier)
        replier.agent = FakeAgent()
        chunks = list(replier.reply_stream([{"role": "user", "content": "hi"}]))
        self.assertEqual("".join(chunks), "你好")
        self.assertTrue(replier.agent.kwargs.get("stream"))
        self.assertEqual(replier.agent.kwargs.get("max_retry"), AssistantReplier.MAX_TOOL_ROUNDS)

    def test_empty_stream_raises(self):
        from tools.assistant import AssistantReplier

        class EmptyAgent:
            def run(self, *args, **kwargs):
                yield ""

        replier = AssistantReplier.__new__(AssistantReplier)
        replier.agent = EmptyAgent()
        with self.assertRaises(ValueError):
            list(replier.reply_stream([{"role": "user", "content": "hi"}]))

    def test_search_tool_only_for_user(self):
        from tools.assistant import AssistantReplier

        self.assertEqual(AssistantReplier._tools(""), [])
        tools = AssistantReplier._tools("11111111-1111-1111-1111-111111111111")
        self.assertEqual([t.tool_info["tool_name"] for t in tools],
                         ["search_my_sessions", "list_my_todos"])
        project_tools = AssistantReplier._tools("11111111-1111-1111-1111-111111111111",
                                                "22222222-2222-2222-2222-222222222222", "run1")
        self.assertEqual([t.tool_info["tool_name"] for t in project_tools],
                         ["search_my_sessions", "list_my_todos",
                          "search_project_records", "propose_log_entry"])

    def test_query_carries_session_summary(self):
        import json as _json

        from tools.assistant import AssistantReplier

        query = _json.loads(AssistantReplier._query(
            [{"role": "user", "content": "继续"}], "早前结论：温度 120 度"
        ))
        self.assertEqual(query["session_summary"], "早前结论：温度 120 度")
        self.assertEqual(query["messages"][0]["content"], "继续")
        no_summary = _json.loads(AssistantReplier._query([{"role": "user", "content": "hi"}]))
        self.assertNotIn("session_summary", no_summary)

    def test_extracts_litellm_chunk_content(self):
        from tools.assistant import _chunk_text

        class Delta:
            content = "OK"

        class Choice:
            delta = Delta()

        class Chunk:
            choices = [Choice()]

        self.assertEqual(_chunk_text(Chunk()), "OK")
        self.assertEqual(_chunk_text({"choices": [{"delta": {"content": "好"}}]}), "好")
        self.assertEqual(_chunk_text("plain"), "plain")
        self.assertEqual(_chunk_text(object()), "")


if __name__ == "__main__":
    unittest.main()
