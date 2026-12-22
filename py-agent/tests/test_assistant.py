import sys
import unittest
import io
import json
import urllib.error
from pathlib import Path
from unittest.mock import patch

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

    def test_stream_usage_cumulative_snapshot_per_round(self):
        """SiliconFlow/DeepSeek：每块都带累计 usage，只能取 finish 处快照，不能相加。"""
        from tools.assistant import AssistantReplier

        class Usage:
            def __init__(self, prompt, completion):
                self.prompt_tokens = prompt
                self.completion_tokens = completion

        class Delta:
            def __init__(self, content):
                self.content = content

        class Choice:
            def __init__(self, content, finish_reason=None):
                self.delta = Delta(content)
                self.finish_reason = finish_reason

        class Chunk:
            def __init__(self, choices, usage=None):
                self.choices = choices
                self.usage = usage

        class FakeAgent:
            def run(self, *args, **kwargs):
                yield Chunk([Choice("你")], Usage(9, 1))
                yield Chunk([Choice("好", "stop")], Usage(9, 2))
                yield Chunk([], Usage(9, 2))  # 尾随空 choices 的最终 usage 快照

        replier = AssistantReplier.__new__(AssistantReplier)
        replier.agent = FakeAgent()
        usage = {}
        chunks = list(replier.reply_stream([{"role": "user", "content": "hi"}], usage=usage))
        self.assertEqual("".join(chunks), "你好")
        self.assertEqual(usage, {"input_tokens": 9, "output_tokens": 2})

    def test_stream_usage_sums_across_tool_rounds(self):
        from tools.assistant import AssistantReplier

        class Delta:
            content = "x"

        class Choice:
            def __init__(self, finish_reason=None):
                self.delta = Delta()
                self.finish_reason = finish_reason

        class Chunk:
            def __init__(self, choices, usage):
                self.choices = choices
                self.usage = {"prompt_tokens": usage[0], "completion_tokens": usage[1]}

        class FakeAgent:
            def run(self, *args, **kwargs):
                yield Chunk([Choice(None)], (5, 1))
                yield Chunk([Choice("tool_calls")], (5, 3))
                yield Chunk([Choice(None)], (7, 2))
                yield Chunk([Choice("stop")], (7, 4))

        replier = AssistantReplier.__new__(AssistantReplier)
        replier.agent = FakeAgent()
        usage = {}
        list(replier.reply_stream([{"role": "user", "content": "hi"}], usage=usage))
        self.assertEqual(usage, {"input_tokens": 12, "output_tokens": 7})

    def test_stream_usage_only_trailing_chunk(self):
        from tools.assistant import AssistantReplier

        class Delta:
            content = "ok"

        class Choice:
            finish_reason = "stop"
            delta = Delta()

        class Chunk:
            def __init__(self, choices, usage=None):
                self.choices = choices
                self.usage = usage

        class FakeAgent:
            def run(self, *args, **kwargs):
                yield Chunk([Choice()])
                yield Chunk([], {"prompt_tokens": 3, "completion_tokens": 4})

        replier = AssistantReplier.__new__(AssistantReplier)
        replier.agent = FakeAgent()
        usage = {}
        list(replier.reply_stream([{"role": "user", "content": "hi"}], usage=usage))
        self.assertEqual(usage, {"input_tokens": 3, "output_tokens": 4})

    def test_reply_returns_usage_and_enables_stream_usage(self):
        from tools.assistant import AssistantReplier

        class Delta:
            content = "好"

        class Choice:
            finish_reason = "stop"
            delta = Delta()

        class Chunk:
            choices = [Choice()]
            usage = {"prompt_tokens": 4, "completion_tokens": 1}

        class FakeAgent:
            def run(self, *args, **kwargs):
                self.kwargs = kwargs
                yield Chunk()

        replier = AssistantReplier.__new__(AssistantReplier)
        replier.agent = FakeAgent()
        from tools.parse import MODEL as _MODEL
        result = replier.reply([{"role": "user", "content": "hi"}])
        self.assertEqual(result["answer"], "好")
        self.assertEqual(result["model"], _MODEL)
        self.assertEqual(result["usage"], {"input_tokens": 4, "output_tokens": 1})
        self.assertTrue(replier.agent.kwargs.get("stream"))
        extra = replier.agent.kwargs["metadata"]["extra_body"]
        self.assertEqual(extra["stream_options"], {"include_usage": True})

    def test_stream_reports_partial_usage_before_finish(self):
        from tools.assistant import AssistantReplier

        class Delta:
            def __init__(self, content):
                self.content = content

        class Choice:
            def __init__(self, content, finish_reason=None):
                self.delta = Delta(content)
                self.finish_reason = finish_reason

        class Usage:
            def __init__(self, prompt, completion):
                self.prompt_tokens = prompt
                self.completion_tokens = completion

        class Chunk:
            def __init__(self, choices, usage=None):
                self.choices = choices
                self.usage = usage

        class FakeAgent:
            def run(self, *args, **kwargs):
                yield Chunk([Choice("你")], Usage(9, 1))
                yield Chunk([Choice("好", "stop")], Usage(9, 2))
                yield Chunk([], Usage(9, 2))

        replier = AssistantReplier.__new__(AssistantReplier)
        replier.agent = FakeAgent()
        usage = {}
        gen = replier.reply_stream([{"role": "user", "content": "hi"}], usage=usage)
        self.assertEqual(next(gen), "你")
        # 流式中途（finish_reason 之前）就能读到当前轮累计快照
        self.assertEqual(usage, {"input_tokens": 9, "output_tokens": 1})
        self.assertEqual(next(gen), "好")
        self.assertEqual(usage, {"input_tokens": 9, "output_tokens": 2})
        with self.assertRaises(StopIteration):
            next(gen)
        self.assertEqual(usage, {"input_tokens": 9, "output_tokens": 2})

    def test_stream_endpoint_emits_usage_event_mid_stream(self):
        from starlette.testclient import TestClient
        from serve import create_app

        class FakeAssistant:
            def reply_stream(self, messages, user_id="", project_id="", run_id="", session_summary="", usage=None):
                if usage is not None:
                    usage.update({"input_tokens": 9, "output_tokens": 1})
                yield "你"
                if usage is not None:
                    usage.update({"input_tokens": 9, "output_tokens": 2})
                yield "好"

        app = create_app(None, None, None, None, "secret", assistant=FakeAssistant())
        client = TestClient(app)
        resp = client.post(
            "/v1/assistant-reply/stream",
            headers={"Authorization": "Bearer secret"},
            json={"messages": [{"role": "user", "content": "hi"}]},
        )
        self.assertEqual(resp.status_code, 200)
        text = resp.text
        self.assertEqual(text.count("event: usage"), 2)
        self.assertLess(text.index("event: usage"), text.index("event: done"))
        self.assertLess(text.index("event: usage"), text.index('"delta": "好"'))
        self.assertIn('"input_tokens": 9', text)
        self.assertIn('"output_tokens": 2', text)

    def test_stream_endpoint_emits_final_usage_before_error_on_upstream_failure(self):
        from starlette.testclient import TestClient
        from serve import create_app

        class FailingAssistant:
            def reply_stream(self, messages, user_id="", project_id="", run_id="", session_summary="", usage=None):
                if usage is not None:
                    usage.update({"input_tokens": 9, "output_tokens": 1})
                yield "你"
                if usage is not None:
                    usage.update({"input_tokens": 9, "output_tokens": 2})
                raise RuntimeError("upstream dropped")

        app = create_app(None, None, None, None, "secret", assistant=FailingAssistant())
        client = TestClient(app)
        resp = client.post(
            "/v1/assistant-reply/stream",
            headers={"Authorization": "Bearer secret"},
            json={"messages": [{"role": "user", "content": "hi"}]},
        )
        self.assertEqual(resp.status_code, 200)
        text = resp.text
        self.assertIn('"delta": "你"', text)
        self.assertEqual(text.count("event: usage"), 2)
        self.assertIn("assistant_reply_failed", text)
        second_usage = text.rindex("event: usage")
        error_at = text.index("event: error")
        self.assertLess(text.index('"output_tokens": 1'), text.index('"output_tokens": 2'))
        self.assertLess(second_usage, error_at)
        self.assertNotIn("event: done", text)


class AssistantApiPostTest(unittest.TestCase):
    def test_http_error_exposes_backend_code_and_message(self):
        from tools.assistant import AssistantReplier

        body = json.dumps(
            {"error": {"code": "quota_exceeded", "message": "今日 AI 助手次数已用完"}}
        ).encode("utf-8")
        err = urllib.error.HTTPError(
            "http://server:8000/api/v1/assistant/tools/propose-log",
            429,
            "Too Many Requests",
            {},
            io.BytesIO(body),
        )
        with patch("urllib.request.urlopen", side_effect=err):
            out = AssistantReplier._api_post("/api/v1/assistant/tools/propose-log", {})
        self.assertEqual(out, "assistant tool failed: HTTP 429 quota_exceeded: 今日 AI 助手次数已用完")

    def test_http_error_with_non_json_body_only_reports_status(self):
        from tools.assistant import AssistantReplier

        err = urllib.error.HTTPError(
            "http://server:8000/api/v1/assistant/tools/my-todos",
            502,
            "Bad Gateway",
            {},
            io.BytesIO(b"<html>bad gateway</html>"),
        )
        with patch("urllib.request.urlopen", side_effect=err):
            out = AssistantReplier._api_post("/api/v1/assistant/tools/my-todos", {})
        self.assertEqual(out, "assistant tool failed: HTTP 502")

    def test_network_error_reports_exception_type(self):
        from tools.assistant import AssistantReplier

        with patch("urllib.request.urlopen", side_effect=TimeoutError()):
            out = AssistantReplier._api_post("/api/v1/assistant/tools/search-sessions", {})
        self.assertEqual(out, "assistant tool failed: TimeoutError")

    def test_missing_service_token_file_returns_tool_error_instead_of_raising(self):
        import os
        from tools.assistant import AssistantReplier

        missing = str(Path(__file__).with_name("__missing_service_token_file__"))
        with patch.dict(os.environ, {"SERVICE_TOKEN_FILE": missing}):
            out = AssistantReplier._api_post("/api/v1/assistant/tools/search-sessions", {})
        self.assertEqual(out, "assistant tool failed: FileNotFoundError")

    def test_list_my_todos_none_date_uses_empty_default(self):
        from tools.assistant import AssistantReplier

        captured = {}

        def fake_post(path, payload):
            captured["path"] = path
            captured["payload"] = payload
            return '{"items":[]}'

        with patch.object(AssistantReplier, "_api_post", staticmethod(fake_post)):
            tools = AssistantReplier._tools("11111111-1111-1111-1111-111111111111", "", "run1")
            list_todos = next(t for t in tools if t.tool_info["tool_name"] == "list_my_todos")
            self.assertEqual(list_todos(date=None), '{"items":[]}')
        self.assertEqual(captured["path"], "/api/v1/assistant/tools/my-todos")
        self.assertEqual(captured["payload"]["date"], "")
        self.assertEqual(captured["payload"]["run_id"], "run1")
        with patch.object(AssistantReplier, "_api_post", staticmethod(fake_post)):
            list_todos(date=" 2026-12-01 ")
        self.assertEqual(captured["payload"]["date"], "2026-12-01")

    def test_required_text_tool_args_accept_none_without_type_error(self):
        from tools.assistant import AssistantReplier

        calls = []

        def fake_post(path, payload):
            calls.append((path, payload))
            return '{"ok":true}'

        with patch.object(AssistantReplier, "_api_post", staticmethod(fake_post)):
            tools = AssistantReplier._tools(
                "11111111-1111-1111-1111-111111111111",
                "22222222-2222-2222-2222-222222222222",
                "run2",
            )
            by_name = {t.tool_info["tool_name"]: t for t in tools}
            self.assertEqual(by_name["search_my_sessions"](query=None), '{"ok":true}')
            self.assertEqual(by_name["search_project_records"](query="  abc  "), '{"ok":true}')
            self.assertEqual(by_name["propose_log_entry"](content=None), '{"ok":true}')
        self.assertEqual(calls[0][0], "/api/v1/assistant/tools/search-sessions")
        self.assertEqual(calls[0][1]["query"], "")
        self.assertEqual(calls[0][1]["run_id"], "run2")
        self.assertEqual(calls[1][0], "/api/v1/assistant/tools/project-search")
        self.assertEqual(calls[1][1]["query"], "abc")
        self.assertEqual(calls[1][1]["project_id"], "22222222-2222-2222-2222-222222222222")
        self.assertEqual(calls[2][0], "/api/v1/assistant/tools/propose-log")
        self.assertEqual(calls[2][1]["content"], "")
        self.assertEqual(calls[2][1]["run_id"], "run2")


class AssistantStreamCloseTest(unittest.TestCase):
    class TrackedStream:
        def __init__(self, chunks, error=None):
            self._chunks = list(chunks)
            self._error = error
            self._index = 0
            self.closed = False

        def __iter__(self):
            return self

        def __next__(self):
            if self._index < len(self._chunks):
                chunk = self._chunks[self._index]
                self._index += 1
                return chunk
            if self._error is not None:
                err, self._error = self._error, None
                raise err
            raise StopIteration

        def close(self):
            self.closed = True

    def test_closes_tracked_stream_when_output_hits_limit(self):
        from tools.assistant import AssistantReplier

        stream = self.TrackedStream(["a" * 5000, "b" * 4000, "c"])

        class FakeAgent:
            def run(self, *args, **kwargs):
                return stream

        replier = AssistantReplier.__new__(AssistantReplier)
        replier.agent = FakeAgent()
        chunks = list(replier.reply_stream([{"role": "user", "content": "hi"}]))
        self.assertEqual(len("".join(chunks)), 8000)
        self.assertTrue(stream.closed)

    def test_whitespace_only_stream_is_rejected_as_empty(self):
        from tools.assistant import AssistantReplier

        stream = self.TrackedStream(["   ", "\n\t"])

        class FakeAgent:
            def run(self, *args, **kwargs):
                return stream

        replier = AssistantReplier.__new__(AssistantReplier)
        replier.agent = FakeAgent()
        usage = {}
        with self.assertRaises(ValueError) as ctx:
            list(replier.reply_stream([{"role": "user", "content": "hi"}], usage=usage))
        self.assertEqual(str(ctx.exception), "empty assistant reply")
        self.assertTrue(stream.closed)
        self.assertEqual(usage, {"input_tokens": 0, "output_tokens": 0})

    def test_closes_tracked_stream_and_keeps_usage_on_error(self):
        from tools.assistant import AssistantReplier

        stream = self.TrackedStream(["a" * 10], error=RuntimeError("upstream dropped"))

        class FakeAgent:
            def run(self, *args, **kwargs):
                return stream

        replier = AssistantReplier.__new__(AssistantReplier)
        replier.agent = FakeAgent()
        usage = {}
        got = []
        with self.assertRaises(RuntimeError):
            for piece in replier.reply_stream([{"role": "user", "content": "hi"}], usage=usage):
                got.append(piece)
        self.assertEqual("".join(got), "a" * 10)
        self.assertTrue(stream.closed)
        self.assertEqual(usage, {"input_tokens": 0, "output_tokens": 0})

    def test_close_failure_does_not_break_completed_stream_or_usage(self):
        from tools.assistant import AssistantReplier

        class BrokenCloseStream(self.TrackedStream):
            def close(self):
                super().close()
                raise RuntimeError("close failed")

        stream = BrokenCloseStream(["ok"])

        class FakeAgent:
            def run(self, *args, **kwargs):
                return stream

        replier = AssistantReplier.__new__(AssistantReplier)
        replier.agent = FakeAgent()
        usage = {}
        chunks = list(replier.reply_stream([{"role": "user", "content": "hi"}], usage=usage))
        self.assertEqual("".join(chunks), "ok")
        self.assertTrue(stream.closed)
        self.assertEqual(usage, {"input_tokens": 0, "output_tokens": 0})

    def test_close_failure_keeps_original_upstream_error(self):
        from tools.assistant import AssistantReplier

        class BrokenCloseStream(self.TrackedStream):
            def close(self):
                super().close()
                raise RuntimeError("close failed")

        stream = BrokenCloseStream(["a"], error=ValueError("upstream dropped"))

        class FakeAgent:
            def run(self, *args, **kwargs):
                return stream

        replier = AssistantReplier.__new__(AssistantReplier)
        replier.agent = FakeAgent()
        with self.assertRaises(ValueError) as ctx:
            list(replier.reply_stream([{"role": "user", "content": "hi"}]))
        self.assertEqual(str(ctx.exception), "upstream dropped")
        self.assertTrue(stream.closed)


if __name__ == "__main__":
    unittest.main()
