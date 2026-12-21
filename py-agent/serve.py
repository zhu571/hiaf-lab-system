import asyncio
import json
import logging
import os
import re
import secrets
from pathlib import Path
from uuid import uuid4

import uvicorn
from starlette.applications import Starlette
from starlette.datastructures import MutableHeaders
from starlette.requests import Request
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

from tools.ask import AskEngine
from tools.assistant import AssistantReplier, validate_assistant_reply
from tools.experience import ExperienceExtractor
from tools.parse import InstrumentFlowDecider, InstrumentInterpreter, ParseError, Parser
from tools.request_context import REQUEST_ID
from tools.stepplan import StepPlanner
from tools.todoplan import TodoPlanner
from tools.weekly import WeeklySummarizer
from tools.translation import FIELDS, LOCALES, SOURCE_LOCALES, Translator, validate_translation

# 全局限流（AR-04）：所有 LLM 端点共享，防止单进程把线程池/上游打满。
# Semaphore 绑定事件循环，测试会创建多个 loop，因此按 loop 懒创建。
MAX_CONCURRENCY = max(1, int(os.getenv("PY_AGENT_MAX_CONCURRENCY", "8")))
_SEMAPHORES: dict[int, asyncio.Semaphore] = {}


def _llm_semaphore() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    sem = _SEMAPHORES.get(id(loop))
    if sem is None:
        sem = asyncio.Semaphore(MAX_CONCURRENCY)
        _SEMAPHORES[id(loop)] = sem
    return sem


def read_token():
    path = os.getenv("PY_AGENT_INTERNAL_TOKEN_FILE")
    if path:
        try:
            return Path(path).read_text().strip()
        except FileNotFoundError:
            import sys
            print(f"WARNING: PY_AGENT_INTERNAL_TOKEN_FILE not found: {path}", file=sys.stderr)
    return os.getenv("PY_AGENT_INTERNAL_TOKEN", "")


def check(cond, msg):
    """请求校验辅助：条件不满足抛 ValueError（端点工厂统一映射 400）。"""
    if not cond:
        raise ValueError(msg)


def _size_ok(data, budget=64_000):
    return isinstance(data, dict) and len(json.dumps(data, ensure_ascii=False)) <= budget


def validate_request(data):
    check(_size_ok(data), "request too large")
    user_input = data.get("user_input")
    history = data.get("history", [])
    commands = data.get("whitelist_commands")
    check(isinstance(user_input, str) and user_input.strip() and len(user_input) <= 1000, "user_input is invalid")
    check(isinstance(history, list) and len(history) <= 10, "history is invalid")
    for item in history:
        check(isinstance(item, dict) and item.get("role") in {"user", "assistant"}
              and isinstance(item.get("content"), str) and len(item["content"]) <= 1000, "history item is invalid")
    check(isinstance(commands, list) and commands and len(commands) <= 100, "whitelist_commands is invalid")
    for command in commands:
        check(isinstance(command, dict) and isinstance(command.get("name"), str), "whitelist command is invalid")
    return user_input.strip(), history, commands


def validate_flow_next(data):
    check(_size_ok(data), "request too large")
    trusted, untrusted = data.get("trusted_context"), data.get("untrusted_inputs", {})
    check(isinstance(trusted, dict) and isinstance(untrusted, dict), "flow context is invalid")
    commands = trusted.get("allowed_commands")
    check(isinstance(commands, list) and 1 <= len(commands) <= 10, "allowed_commands is invalid")
    for command in commands:
        check(isinstance(command, dict) and command.get("name") in {"set_frequency", "measure_single"}
              and command.get("risk") != "red", "flow command is invalid")
    check(trusted.get("flow_kind") == "impedance_frequency_sweep", "flow_kind is invalid")
    grid = trusted.get("frequency_grid")
    check(isinstance(grid, list) and 2 <= len(grid) <= 50
          and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in grid), "frequency_grid is invalid")
    return trusted, untrusted


def validate_step_plan(data):
    check(_size_ok(data), "request too large")
    kind = data.get("kind")
    prompt = data.get("prompt")
    context = data.get("context") or {}
    check(kind in {"assembly", "experiment"}, "kind is invalid")
    check(isinstance(prompt, str) and prompt.strip() and len(prompt) <= 4000, "prompt is invalid")
    check(isinstance(context, dict), "context is invalid")
    return kind, prompt.strip(), context


REPORT_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def validate_daily_parse(data):
    check(_size_ok(data), "request too large")
    raw_text = data.get("raw_text")
    projects = data.get("projects")
    report_date = data.get("report_date")
    linked_logs = data.get("linked_logs", [])
    check(isinstance(raw_text, str) and 1 <= len(raw_text.strip()) <= 4000, "raw_text is invalid")
    check(isinstance(projects, list) and 1 <= len(projects) <= 50, "projects is invalid")
    for project in projects:
        check(isinstance(project, dict) and isinstance(project.get("id"), str) and isinstance(project.get("name"), str),
              "project is invalid")
    check(isinstance(report_date, str) and REPORT_DATE.match(report_date), "report_date is invalid")
    check(isinstance(linked_logs, list) and len(linked_logs) <= 20, "linked_logs is invalid")
    for log in linked_logs:
        check(isinstance(log, dict), "linked_log is invalid")
        check(isinstance(log.get("project_id"), str) and log["project_id"].strip(), "linked_log project is invalid")
        check(isinstance(log.get("category"), str) and log["category"] in {
            "general", "assembly", "test", "cryo", "rf", "vacuum", "beam", "data_analysis"
        }, "linked_log category is invalid")
        check(isinstance(log.get("content"), str) and 1 <= len(log["content"].strip()) <= 2000, "linked_log content is invalid")
        check(isinstance(log.get("occurred_at"), str) and re.match(
            r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$", log["occurred_at"]
        ), "linked_log occurred_at is invalid")
        check(log.get("content_status") in {"draft", "confirmed", "locked"}, "linked_log status is invalid")
    return raw_text.strip(), projects, report_date, linked_logs


def validate_todo_add(data):
    check(_size_ok(data), "request too large")
    raw_text = data.get("raw_text")
    user_id = data.get("user_id")
    check(isinstance(raw_text, str) and raw_text.strip() and len(raw_text.strip()) <= 2000, "raw_text is invalid")
    check(isinstance(user_id, str) and user_id.strip() and len(user_id.strip()) <= 128, "user_id is invalid")
    return raw_text.strip(), user_id.strip()


def validate_todo_daily(data):
    check(_size_ok(data), "request too large")
    user_id = data.get("user_id")
    yesterday_report = data.get("yesterday_report", "")
    open_issues = data.get("open_issues", [])
    existing_titles = data.get("existing_titles", [])
    check(isinstance(user_id, str) and user_id.strip() and len(user_id.strip()) <= 128, "user_id is invalid")
    check(isinstance(yesterday_report, str) and len(yesterday_report) <= 20_000, "yesterday_report is invalid")
    check(isinstance(open_issues, list) and len(open_issues) <= 50, "open_issues is invalid")
    for issue in open_issues:
        check(isinstance(issue, dict), "open_issue is invalid")
        check(isinstance(issue.get("id"), str) and issue.get("id")
              and isinstance(issue.get("title"), str) and issue.get("title"), "open_issue fields are invalid")
    check(isinstance(existing_titles, list) and len(existing_titles) <= 50, "existing_titles is invalid")
    for title in existing_titles:
        check(isinstance(title, str) and len(title) <= 300, "existing_title is invalid")
    return user_id.strip(), yesterday_report, open_issues, existing_titles


def validate_ask(data):
    """AI 智能查询：question ≤ 1000 字符（strip 非空）、schema ≤ 64KB、history 可选（≤10 条）、
    context 可选（AI-3 实验室最近上下文，≤8000 字符，为空等效零行为变化）、
    user_id 必填（≤128 字符，Go Chat 下发的提问用户，execute 回调回传做行级隔离）。"""
    check(_size_ok(data), "request too large")
    question = data.get("question")
    schema = data.get("schema")
    history = data.get("history", [])
    context = data.get("context", "")
    user_id = data.get("user_id")
    check(isinstance(question, str) and question.strip() and len(question) <= 1000, "question is invalid")
    check(isinstance(schema, str) and len(schema) <= 64_000, "schema is invalid")
    check(isinstance(history, list) and len(history) <= 10, "history is invalid")
    for item in history:
        check(isinstance(item, dict) and item.get("role") in {"user", "assistant"}
              and isinstance(item.get("content"), str) and len(item["content"]) <= 1000, "history item is invalid")
    check(isinstance(context, str) and len(context) <= 8000, "context is invalid")
    check(isinstance(user_id, str) and user_id.strip() and len(user_id.strip()) <= 128, "user_id is invalid")
    project_tables = data.get("project_tables")
    if project_tables is not None:
        check(isinstance(project_tables, list) and len(project_tables) <= 20, "project_tables is invalid")
        for table in project_tables:
            check(isinstance(table, str) and re.fullmatch(r"[a-z_][a-z0-9_]*", table) is not None,
                  "project_tables item is invalid")
    return question.strip(), schema, history, context.strip(), user_id.strip(), project_tables


def validate_weekly_request(data):
    """周报生成：week_start/week_end 为 YYYY-MM-DD，reports 1-100 条，issue_stats 计数非负。

    周报载荷远大于其他端点（整周日报），预算单独放宽到 512KB——与 Go 侧
    weekly.limitReports 的 480KB 上限对齐（含 JSON 转义余量），超限即 400 是契约边界。
    """
    check(_size_ok(data, budget=512_000), "request too large")
    week_start = data.get("week_start")
    week_end = data.get("week_end")
    reports = data.get("reports")
    issue_stats = data.get("issue_stats", {})
    check(isinstance(week_start, str) and REPORT_DATE.match(week_start), "week_start is invalid")
    check(isinstance(week_end, str) and REPORT_DATE.match(week_end), "week_end is invalid")
    check(week_end >= week_start, "week_end must be >= week_start")
    check(isinstance(reports, list) and 1 <= len(reports) <= 100, "reports is invalid")
    for report in reports:
        check(isinstance(report, dict), "report is invalid")
        check(isinstance(report.get("report_date"), str) and REPORT_DATE.match(report.get("report_date")),
              "report date is invalid")
        check(isinstance(report.get("author_name"), str) and len(report.get("author_name", "")) <= 128,
              "report author is invalid")
        check(isinstance(report.get("raw_text"), str) and len(report.get("raw_text", "")) <= 8000,
              "report raw_text is invalid")
        check(isinstance(report.get("summary"), str) and len(report.get("summary", "")) <= 3000,
              "report summary is invalid")
    check(isinstance(issue_stats, dict), "issue_stats is invalid")
    for key, value in issue_stats.items():
        check(key in {"created", "resolved", "open_high_critical"}, "issue_stats key is invalid")
        check(isinstance(value, int) and not isinstance(value, bool) and value >= 0, "issue_stats value is invalid")
    return week_start, week_end, reports, issue_stats

def validate_translation_request(data):
    check(_size_ok(data), "request too large")
    source = data.get("source_text")
    source_locale, target, field = data.get("source_locale"), data.get("target_locale"), data.get("field")
    terms = data.get("protected_terms", [])
    check(isinstance(source, str) and 1 <= len(source.strip()) <= 4000, "source_text is invalid")
    check(source_locale in SOURCE_LOCALES and target in LOCALES and field in FIELDS, "translation locale or field is invalid")
    check(isinstance(terms, list) and len(terms) <= 100, "protected_terms is invalid")
    check(all(isinstance(term, str) and 0 < len(term) <= 128 for term in terms), "protected_term is invalid")
    return source.strip(), source_locale, target, field, terms


def validate_experience_extract(data):
    """经验候选提取：issues 1-50 条，字段长度收紧（与 Go 侧 limitIssues 上限对齐）。

    载荷可能较大（含描述/评论），预算放宽到 512KB；超限即 400 是契约边界。
    """
    check(_size_ok(data, budget=512_000), "request too large")
    issues = data.get("issues")
    check(isinstance(issues, list) and 1 <= len(issues) <= 50, "issues is invalid")
    for issue in issues:
        check(isinstance(issue, dict), "issue is invalid")
        check(isinstance(issue.get("id"), str) and issue.get("id") and len(issue.get("id", "")) <= 128,
              "issue id is invalid")
        check(isinstance(issue.get("project_id"), str) and len(issue.get("project_id", "")) <= 128,
              "issue project_id is invalid")
        check(isinstance(issue.get("title"), str) and issue.get("title") and len(issue.get("title", "")) <= 256,
              "issue title is invalid")
        check(isinstance(issue.get("description"), str) and len(issue.get("description", "")) <= 4000,
              "issue description is invalid")
        check(isinstance(issue.get("run_id"), str) and len(issue.get("run_id", "")) <= 128,
              "issue run_id is invalid")
        comments = issue.get("comments", [])
        check(isinstance(comments, list) and len(comments) <= 20, "issue comments are invalid")
        for comment in comments:
            check(isinstance(comment, str) and len(comment) <= 1000, "issue comment is invalid")
    return issues


class RequestIDMiddleware:
    """纯 ASGI 中间件：读 Go 透传的 X-Request-Id，写入 contextvar 与响应头（AR-07）。"""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = dict(scope.get("headers") or [])
        request_id = headers.get(b"x-request-id", b"").decode("latin-1").strip()
        if not request_id:
            request_id = "py-" + uuid4().hex
        REQUEST_ID.set(request_id)

        async def send_with_id(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["X-Request-Id"] = request_id
            await send(message)

        await self.app(scope, receive, send_with_id)


def create_app(interpreter, planner, parser, todo_planner, token, ask_engine=None, weekly=None, extractor=None, translator=None, flow_decider=None, assistant=None):
    def make_endpoint(validate, handler, parse_error_code):
        """端点工厂：统一 Bearer 鉴权、JSON 解析（64KB 上限）、三态异常映射（400/422/502）。

        handler 接收 (validated, 原始 dict)：interpret 需读原始 data 的
        instrument_id/instrument_name（validate_request 不校验这两字段）。
        """
        async def endpoint(request: Request):
            supplied = request.headers.get("authorization", "").removeprefix("Bearer ")
            if not token or not secrets.compare_digest(supplied, token):
                return JSONResponse({"error": "unauthorized"}, status_code=401)
            try:
                data = await request.json()
                async with _llm_semaphore():
                    result = await handler(validate(data), data)
                return JSONResponse(result)
            except (ValueError, json.JSONDecodeError):
                return JSONResponse({"error": "bad_request"}, status_code=400)
            except ParseError:
                return JSONResponse({"error": parse_error_code}, status_code=422)
            except Exception:
                return JSONResponse({"error": "provider_unavailable"}, status_code=502)
        return endpoint

    async def health(_request):
        return JSONResponse({"status": "ok"})

    # 同步 LLM 调用一律 asyncio.to_thread 放线程池，避免慢请求阻塞整个事件循环（C1 缺口 C）。

    async def do_interpret(validated, data):
        user_input, history, commands = validated
        return await asyncio.to_thread(
            interpreter.interpret,
            str(data.get("instrument_id", ""))[:128], str(data.get("instrument_name", ""))[:256],
            commands, user_input, history,
        )

    async def do_flow_next(validated, _data):
        if flow_decider is None:
            raise RuntimeError("instrument flow decider is not configured")
        return await asyncio.to_thread(flow_decider.decide, *validated)

    async def do_step_plan(validated, _data):
        kind, prompt, context = validated
        return await asyncio.to_thread(planner.plan, kind, prompt, context)

    async def do_daily_parse(validated, _data):
        raw_text, projects, report_date, linked_logs = validated
        return await asyncio.to_thread(parser.parse_daily_logs, raw_text, projects, report_date, linked_logs)

    async def do_todo_add(validated, _data):
        raw_text, user_id = validated
        return await asyncio.to_thread(todo_planner.parse_add, raw_text, user_id)

    async def do_todo_daily(validated, _data):
        user_id, yesterday_report, open_issues, existing_titles = validated
        return await asyncio.to_thread(
            todo_planner.generate_daily, user_id, yesterday_report, open_issues, existing_titles,
        )

    async def do_ask(validated, _data):
        if ask_engine is None:
            raise RuntimeError("ask engine is not configured")
        question, schema, history, context, user_id, project_tables = validated
        # 总超时 60s 预算（规划 25s + 执行 5s + 整合 25s + 余量；重试共享同一预算）：
        # 两步 LLM 规划 + 一次执行 + 一次整合整体 wait_for，超时 → 502 provider_unavailable。
        return await asyncio.wait_for(
            asyncio.to_thread(ask_engine.ask, question, schema, history, context, user_id, project_tables),
            timeout=AskEngine.TOTAL_TIMEOUT,
        )

    async def do_weekly(validated, _data):
        if weekly is None:
            raise RuntimeError("weekly summarizer is not configured")
        week_start, week_end, reports, issue_stats = validated
        # 两步 LLM（digest + write）整体超时 300s（每步 ≤180s 预算，重试共享），超时 → 502。
        return await asyncio.wait_for(
            asyncio.to_thread(weekly.summarize, week_start, week_end, reports, issue_stats),
            timeout=WeeklySummarizer.TOTAL_TIMEOUT,
        )

    async def do_experience_extract(validated, _data):
        if extractor is None:
            raise RuntimeError("experience extractor is not configured")
        issues = validated
        # 单步 LLM 整体超时 240s（≤180s 预算，重试共享），超时 → 502。
        return await asyncio.wait_for(
            asyncio.to_thread(extractor.extract, issues),
            timeout=ExperienceExtractor.TOTAL_TIMEOUT,
        )

    async def do_translation(validated, _data):
        if translator is None:
            raise RuntimeError("translator is not configured")
        return await asyncio.to_thread(translator.translate, *validated)

    async def do_assistant_reply(validated, _data):
        if assistant is None:
            raise RuntimeError("assistant replier is not configured")
        return await asyncio.wait_for(
            asyncio.to_thread(assistant.reply, validated, _data.get("user_id", ""),
                              _data.get("project_id", ""), _data.get("run_id", ""),
                              _data.get("session_summary", "")),
            timeout=AssistantReplier.TOTAL_TIMEOUT,
        )

    async def assistant_reply_stream(request: Request):
        supplied = request.headers.get("authorization", "").removeprefix("Bearer ")
        if not token or not secrets.compare_digest(supplied, token):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        if assistant is None:
            return JSONResponse({"error": "assistant_reply_failed"}, status_code=502)
        try:
            data = await request.json()
            validated = validate_assistant_reply(data)
        except (ValueError, json.JSONDecodeError):
            return JSONResponse({"error": "bad_request"}, status_code=400)

        def gen():
            try:
                usage = {}
                last_usage = None
                for chunk in assistant.reply_stream(validated, data.get("user_id", ""),
                                                    data.get("project_id", ""), data.get("run_id", ""),
                                                    data.get("session_summary", ""), usage=usage):
                    yield f"data: {json.dumps({'delta': chunk}, ensure_ascii=False)}\n\n"
                    # 流式期间 usage 可能已更新（累计快照）：立即下发，客户端取消时也能保留已消耗 token。
                    snapshot = (usage.get("input_tokens", 0), usage.get("output_tokens", 0))
                    if (snapshot[0] or snapshot[1]) and snapshot != last_usage:
                        last_usage = snapshot
                        yield f"event: usage\ndata: {json.dumps(usage)}\n\n"
                snapshot = (usage.get("input_tokens", 0), usage.get("output_tokens", 0))
                if (snapshot[0] or snapshot[1]) and snapshot != last_usage:
                    yield f"event: usage\ndata: {json.dumps(usage)}\n\n"
                yield "event: done\ndata: {}\n\n"
            except Exception:
                # 上游异常前 reply_stream 的 finally 可能又结算了 usage：先把最新快照发给 Go，
                # 再下发 error 事件（与正常路径一样，usage 事件始终早于终止事件）。
                snapshot = (usage.get("input_tokens", 0), usage.get("output_tokens", 0))
                if (snapshot[0] or snapshot[1]) and snapshot != last_usage:
                    yield f"event: usage\ndata: {json.dumps(usage)}\n\n"
                yield 'event: error\ndata: {"message":"assistant_reply_failed"}\n\n'

        return StreamingResponse(
            gen(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    app = Starlette(routes=[
        Route("/health", health),
        Route("/v1/interpret", make_endpoint(validate_request, do_interpret, "interpretation_failed"), methods=["POST"]),
        Route("/v1/instrument-flow-next", make_endpoint(validate_flow_next, do_flow_next, "flow_decision_failed"), methods=["POST"]),
        Route("/v1/step-plan", make_endpoint(validate_step_plan, do_step_plan, "planning_failed"), methods=["POST"]),
        Route("/v1/daily-parse", make_endpoint(validate_daily_parse, do_daily_parse, "daily_parse_failed"), methods=["POST"]),
        Route("/v1/todo-add", make_endpoint(validate_todo_add, do_todo_add, "todo_add_failed"), methods=["POST"]),
        Route("/v1/todo-daily", make_endpoint(validate_todo_daily, do_todo_daily, "todo_daily_failed"), methods=["POST"]),
        Route("/v1/ask", make_endpoint(validate_ask, do_ask, "ask_failed"), methods=["POST"]),
        Route("/v1/weekly-summary", make_endpoint(validate_weekly_request, do_weekly, "weekly_summary_failed"), methods=["POST"]),
        Route("/v1/experience-extract", make_endpoint(validate_experience_extract, do_experience_extract, "experience_extract_failed"), methods=["POST"]),
        Route("/v1/translate", make_endpoint(validate_translation_request, do_translation, "translation_failed"), methods=["POST"]),
        Route("/v1/assistant-reply", make_endpoint(validate_assistant_reply, do_assistant_reply, "assistant_reply_failed"), methods=["POST"]),
        Route("/v1/assistant-reply/stream", assistant_reply_stream, methods=["POST"]),
    ])
    app.add_middleware(RequestIDMiddleware)
    return app


class _RequestIDLogFilter(logging.Filter):
    """把 contextvar 里的 request_id 注入每条日志（AR-07）。"""

    def filter(self, record):
        record.request_id = REQUEST_ID.get() or "-"
        return True


def _configure_logging():
    handler = logging.StreamHandler()
    handler.addFilter(_RequestIDLogFilter())
    logging.basicConfig(
        level=logging.INFO,
        handlers=[handler],
        format="%(asctime)s %(levelname)s %(name)s [%(request_id)s] %(message)s",
        force=True,
    )


def build_app():
    """uvicorn factory：每个 worker 进程各自构造一份 app（AR-04）。"""
    api_key = os.getenv("DEEPSEEK_API_KEY")
    if not api_key:
        raise RuntimeError("DEEPSEEK_API_KEY environment variable is not set")
    daily_prompt = Path(__file__).parent / "prompts" / "daily_logs.txt"
    return create_app(
        InstrumentInterpreter(api_key), StepPlanner(api_key),
        Parser(api_key, prompt_path=daily_prompt), TodoPlanner(api_key), read_token(),
        ask_engine=AskEngine(api_key),
        weekly=WeeklySummarizer(api_key),
        extractor=ExperienceExtractor(api_key),
        translator=Translator(api_key),
        flow_decider=InstrumentFlowDecider(api_key),
        assistant=AssistantReplier(api_key),
    )


if __name__ == "__main__":
    _configure_logging()
    # UVICORN_WORKERS > 1 时每进程独立 Parse/AskEngine；总并发 ≈ workers * PY_AGENT_MAX_CONCURRENCY。
    workers = max(1, int(os.getenv("UVICORN_WORKERS", "1")))
    uvicorn.run("serve:build_app", factory=True, workers=workers, host="0.0.0.0", port=8001)
