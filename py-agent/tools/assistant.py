import json
import os
import urllib.error
import urllib.request
from pathlib import Path

from tools.parse import MODEL, BASE_URL, ensure_safe


class AssistantReplier:
    """多人助手单轮回复：无工具、无技能、无记忆的 LightAgent。

    只做“基于历史的自然语言回答”，不执行任何工具；写动作仍走候选审批链路。
    所有用户/助手文本过 ensure_safe，防止提示注入被当成系统指令。
    """

    TOTAL_TIMEOUT = 120
    # 一次提问允许的模型轮次：LightAgent 每触发一轮工具调用消耗一次 max_retry，
    # 2 轮时“先检索再回答”的常见路径会直接耗尽，故放宽到 4 轮。
    MAX_TOOL_ROUNDS = 4

    def __init__(self, api_key, prompt_path=None):
        from LightAgent import LightAgent, ToolRegistry

        prompts = Path(__file__).parents[1] / "prompts"
        self.agent = LightAgent(
            name="assistant-replier",
            model=MODEL,
            base_url=BASE_URL,
            api_key=api_key,
            instructions=Path(prompt_path or prompts / "assistant_chat.txt").read_text(),
            tools=[],
            filter_tools=True,
            tree_of_thought=False,
            memory=None,
            self_learning=False,
            auto_discover_skills=False,
            debug=False,
        )
        self.agent.tool_registry = ToolRegistry()
        self.agent.loaded_tools = {}

    def reply(self, messages, user_id="", project_id="", run_id="", session_summary=""):
        """messages: [{role: user|assistant, content: str}]，返回 {answer, model, usage}。

        非流式接口内部复用流式收集（LightAgent 0.9.4 非流式路径不暴露 usage）。
        """
        usage = {}
        answer = "".join(
            self.reply_stream(messages, user_id, project_id, run_id, session_summary, usage=usage)
        ).strip()
        if not answer:
            raise ValueError("empty assistant reply")
        return {"answer": answer[:8000], "model": MODEL, "usage": usage}

    def reply_stream(self, messages, user_id="", project_id="", run_id="", session_summary="", usage=None):
        """流式版本：逐块 yield 文本；结束时校验非空并限制总长度。

        usage 传入 dict 时，结束时回填 {"input_tokens", "output_tokens"}（按轮累计；
        SiliconFlow/DeepSeek 流式 usage 为累计快照，每轮在 finish_reason 处取最后一次快照）。
        """
        query = self._query(messages, session_summary)
        stream = self.agent.run(
            query,
            tools=self._tools(user_id, project_id, run_id),
            use_skills=False,
            max_retry=self.MAX_TOOL_ROUNDS,
            stream=True,
            metadata={"extra_body": {
                "thinking": {"type": "disabled"},
                "stream_options": {"include_usage": True},
            }},
        )
        total = 0
        has_visible_text = False
        acc = _UsageAccumulator()
        try:
            for chunk in stream:
                acc.feed(chunk)
                if usage is not None:
                    # 中途也回填「已结算轮次 + 当前轮累计快照」的用量，供 SSE 提前下发；
                    # 客户端取消后 Go 侧可据此把已消耗 token 记到 cancelled run 上。
                    snap = acc.current()
                    if snap.get("input_tokens") != usage.get("input_tokens") or snap.get("output_tokens") != usage.get("output_tokens"):
                        usage.update(snap)
                text = _chunk_text(chunk)
                if not text:
                    continue
                if text.strip():
                    has_visible_text = True
                remaining = 8000 - total
                if remaining <= 0:
                    break
                text = text[:remaining]
                total += len(text)
                yield text
        finally:
            # 达到 8000 字上限 break 或上游流异常时也关闭底层流并结算已累计 usage，避免连接/生成器悬挂。
            try:
                close = getattr(stream, "close", None)
                if callable(close):
                    close()
            except Exception:
                # 关闭上游流失败不应覆盖已产出内容或原始上游异常；usage 仍要在 finally 结算。
                pass
            finally:
                acc.close()
                if usage is not None:
                    usage.update(acc.result())
        if total == 0 or not has_visible_text:
            raise ValueError("empty assistant reply")

    @staticmethod
    def _tools(user_id, project_id="", run_id=""):
        tools = []

        def search_my_sessions(query: str) -> str:
            """搜索当前用户自己的助手会话（只读）。"""
            query_text = "" if query is None else str(query).strip()
            ensure_safe(query_text)
            return AssistantReplier._api_post(
                "/api/v1/assistant/tools/search-sessions",
                {"user_id": user_id, "query": query_text[:200], "limit": 5, "run_id": run_id},
            )

        search_my_sessions.tool_info = {
            "tool_name": "search_my_sessions",
            "tool_title": "搜索我的助手会话",
            "tool_description": "按关键词搜索当前用户自己的助手历史会话，只读。",
            "tool_params": [
                {"name": "query", "description": "搜索关键词", "type": "string", "required": True},
            ],
        }
        if user_id:
            tools.append(search_my_sessions)

        def list_my_todos(date: str = "") -> str:
            """列出当前用户某天的待办（只读，默认今天）。"""
            date_text = "" if date is None else str(date).strip()
            ensure_safe(date_text)
            return AssistantReplier._api_post(
                "/api/v1/assistant/tools/my-todos",
                {"user_id": user_id, "date": date_text[:10], "limit": 10, "run_id": run_id},
            )

        list_my_todos.tool_info = {
            "tool_name": "list_my_todos",
            "tool_title": "查看我的待办",
            "tool_description": "列出当前用户指定日期（默认今天，格式 YYYY-MM-DD）的未完成待办，只读。",
            "tool_params": [
                {"name": "date", "description": "日期 YYYY-MM-DD，留空表示今天", "type": "string", "required": False},
            ],
        }
        if user_id:
            tools.append(list_my_todos)

        def search_project_records(query: str) -> str:
            """搜索当前项目内的日志、Issue、经验、扫描（只读）。"""
            query_text = "" if query is None else str(query).strip()
            ensure_safe(query_text)
            return AssistantReplier._api_post(
                "/api/v1/assistant/tools/project-search",
                {
                    "user_id": user_id,
                    "project_id": project_id,
                    "query": query_text[:200],
                    "limit": 5,
                    "run_id": run_id,
                },
            )

        search_project_records.tool_info = {
            "tool_name": "search_project_records",
            "tool_title": "搜索项目记录",
            "tool_description": "按关键词搜索当前项目内的日志、Issue、经验库、扫描记录和实验批次，只读。",
            "tool_params": [
                {"name": "query", "description": "搜索关键词", "type": "string", "required": True},
            ],
        }
        if user_id and project_id:
            tools.append(search_project_records)

        def propose_log_entry(content: str) -> str:
            """为当前项目提议一条日志，进入人工审批，不直接写入。"""
            content_text = "" if content is None else str(content).strip()
            ensure_safe(content_text)
            return AssistantReplier._api_post(
                "/api/v1/assistant/tools/propose-log",
                {
                    "user_id": user_id,
                    "project_id": project_id,
                    "content": content_text[:4000],
                    "run_id": run_id,
                },
            )

        propose_log_entry.tool_info = {
            "tool_name": "propose_log_entry",
            "tool_title": "提议写入日志",
            "tool_description": "为当前项目提议一条日志记录；需要 maintainer/admin 审批后才写入，调用本身不写数据。",
            "tool_params": [
                {"name": "content", "description": "日志正文", "type": "string", "required": True},
            ],
        }
        if user_id and project_id:
            tools.append(propose_log_entry)
        return tools

    @staticmethod
    def _api_post(path, payload):
        base = os.getenv("GO_API_BASE", "http://server:8000").rstrip("/")
        try:
            token = ""
            token_file = os.getenv("SERVICE_TOKEN_FILE", "")
            if token_file:
                token = Path(token_file).read_text().strip()
            req = urllib.request.Request(
                base + path,
                data=json.dumps(payload, ensure_ascii=False).encode(),
                headers={"Content-Type": "application/json", "Authorization": "Bearer " + token},
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                return resp.read().decode("utf-8")[:4000]
        except urllib.error.HTTPError as exc:
            # Go 侧统一错误体为 {"error":{"code","message"},"request_id"}；把业务码/文案带回给模型，
            # 便于它向用户说明原因（如 429 quota_exceeded、400 invalid_request），而不是只看到 HTTPError。
            detail = f"HTTP {exc.code}"
            try:
                payload = json.loads(exc.read().decode("utf-8", "replace"))
                err = payload.get("error") if isinstance(payload, dict) else None
                if isinstance(err, dict):
                    code = str(err.get("code") or "").strip()
                    message = str(err.get("message") or "").strip()
                    if code:
                        detail += " " + code
                    if message:
                        detail += ": " + message[:200]
            except Exception:
                pass
            finally:
                exc.close()
            return "assistant tool failed: " + detail
        except Exception as exc:
            return "assistant tool failed: " + type(exc).__name__

    @staticmethod
    def _query(messages, session_summary=""):
        """把消息与（可选的）会话摘要序列化成一个 JSON 查询。"""
        payload = {"messages": AssistantReplier._safe_messages(messages)}
        summary = str(session_summary or "").strip()
        if summary:
            ensure_safe(summary)
            payload["session_summary"] = summary[:2000]
        return json.dumps(payload, ensure_ascii=False)

    @staticmethod
    def _safe_messages(messages):
        safe_messages = []
        for message in messages:
            role = message.get("role")
            content = str(message.get("content", ""))
            ensure_safe(content)
            safe_messages.append({"role": role, "content": content[:4000]})
        return safe_messages


def _chunk_text(chunk):
    """从 LiteLLM ChatCompletionChunk / dict / str 中取增量文本。"""
    if isinstance(chunk, str):
        return chunk
    if isinstance(chunk, dict):
        choices = chunk.get("choices") or []
        if not choices:
            return ""
        delta = (choices[0] or {}).get("delta") or {}
        content = delta.get("content") if isinstance(delta, dict) else None
        return content or ""
    choices = getattr(chunk, "choices", None) or []
    if choices:
        delta = getattr(choices[0], "delta", None)
        content = getattr(delta, "content", None) if delta is not None else None
        if content:
            return content
    return ""


def _chunk_has_choices(chunk):
    if isinstance(chunk, str):
        return False
    if isinstance(chunk, dict):
        return bool(chunk.get("choices"))
    return bool(getattr(chunk, "choices", None))


def _chunk_finish_reason(chunk):
    if isinstance(chunk, str):
        return None
    if isinstance(chunk, dict):
        choices = chunk.get("choices") or []
        if not choices or not isinstance(choices[0], dict):
            return None
        return choices[0].get("finish_reason")
    choices = getattr(chunk, "choices", None) or []
    if not choices:
        return None
    return getattr(choices[0], "finish_reason", None)


def _chunk_usage(chunk):
    """取 chunk 上的 usage 快照 (prompt_tokens, completion_tokens)；无则 None。"""
    if isinstance(chunk, str):
        return None
    usage = chunk.get("usage") if isinstance(chunk, dict) else getattr(chunk, "usage", None)
    if not usage:
        return None
    if isinstance(usage, dict):
        prompt = usage.get("prompt_tokens")
        completion = usage.get("completion_tokens")
    else:
        prompt = getattr(usage, "prompt_tokens", None)
        completion = getattr(usage, "completion_tokens", None)
    if prompt is None and completion is None:
        return None
    return int(prompt or 0), int(completion or 0)


class _UsageAccumulator:
    """累计一次提问的 token 用量（兼容不同 provider 的流式 usage 形态）。

    - SiliconFlow/DeepSeek：每个 chunk 都带 usage，且 completion_tokens 是**累计增量**，
      因此不能逐 chunk 相加，只能在 finish_reason 处取该轮最后一次快照；
    - 部分 provider：只在最后一个空 choices 的 chunk 带 usage，此时在轮次结束后补取；
    - 多轮工具循环：每轮各取一次快照并累加。
    """

    def __init__(self):
        self.input_tokens = 0
        self.output_tokens = 0
        self._snap = None
        self._fallback = None
        self._closed = False

    def feed(self, chunk):
        usage = _chunk_usage(chunk)
        if _chunk_has_choices(chunk):
            # 上一轮以「空 choices 的 usage 尾块」收尾时，先结算上一轮
            if not self._closed and self._fallback is not None:
                self._flush()
            self._closed = False
            if usage is not None:
                self._snap = usage
            if _chunk_finish_reason(chunk) is not None:
                self._flush()
        elif usage is not None:
            self._fallback = usage

    def _flush(self):
        snap = self._snap or self._fallback
        if snap is not None:
            self.input_tokens += snap[0]
            self.output_tokens += snap[1]
            self._closed = True
        self._snap = None
        self._fallback = None

    def close(self):
        if not self._closed:
            self._flush()

    def current(self):
        """已结算轮次 + 当前轮尚未 flush 的累计快照（供流式期间提前上报；不含已 flush 的尾随重复快照）。"""
        input_tokens, output_tokens = self.input_tokens, self.output_tokens
        if not self._closed:
            snap = self._snap or self._fallback
            if snap is not None:
                input_tokens += snap[0]
                output_tokens += snap[1]
        return {"input_tokens": input_tokens, "output_tokens": output_tokens}

    def result(self):
        return {"input_tokens": self.input_tokens, "output_tokens": self.output_tokens}


def validate_assistant_reply(data):
    messages = data.get("messages")
    if not isinstance(messages, list) or not messages or len(messages) > 20:
        raise ValueError("messages must contain 1-20 items")
    summary = data.get("session_summary", "")
    if summary is None:
        summary = ""
    if not isinstance(summary, str) or len(summary) > 2000:
        raise ValueError("invalid session summary")
    if summary.strip():
        ensure_safe(summary)
    out = []
    for message in messages:
        if not isinstance(message, dict):
            raise ValueError("message must be an object")
        role = message.get("role")
        content = message.get("content")
        if role not in ("user", "assistant"):
            raise ValueError("unsupported role")
        if not isinstance(content, str) or not content.strip() or len(content) > 4000:
            raise ValueError("invalid content")
        out.append({"role": role, "content": content})
    return out
