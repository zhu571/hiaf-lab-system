# AI 每日待办生成 / 顺延逻辑修复记录（2026-12-17）

本文记录生产 `2026-12-17` 发现的“AI 处理今日待办”问题：现象、根因、新口径、代码变更、测试、
数据修复与后续观察项。新口径同步写入 `docs/api-contract.md` §3.15「定时任务与 AI 每日建议口径」。

## 1. 现象（生产数据）

- `2026-12-17` 管理员 `/api/v1/todos?date=2026-12-17&scope=all&status=open` 返回的待办
  **60 条全部是 `source=daily_llm` 的 AI 建议且 `status=pending`**，无一条人工/issue 待办。
- 这些行的 `created_at` 分布在 `2026-11-17` 至 `2026-12-16` 的约 22 个 23:00 生成时刻，
  每个生成日新增 2–4 条；最早的已在「今日待办」里连续挂了约一个月。
- 审计 `todos.rollover` 每天 08:30 的 `count` 持续为 58–61（2026-12-16 为 60，2026-12-17 为 58）：
  每天早晨把前一天的 AI 建议原样顺延到今天。
- `daily_reports` 最近一份**非空** `raw_text` 是 `2026-08-31`（96 字）；`2026-11-25` 等最近日期的
  `raw_text`/`summary` 均为空草稿。也就是说 LLM 连续数月拿 8 月的旧日报生成“明日待办”。

## 2. 根因

1. **无界“最新日报”**：`todos/httpReportFetcher.FetchLatestReport` 调
   `GET /api/v1/daily-reports/by-date?latest=true&user_id=…`，`latest=true` 返回任意日期里最近一份
   非空日报（`GetLatestReportBefore(userID, reportDate)` 只以上界过滤，不限制下界）。
   用户没有新日报时，旧日报永远被当成“昨日日报”喂给 `/v1/todo-daily`，每天产出换词不换意的建议。
2. **AI 建议被当普通待办顺延**：`Repository.Rollover` 把所有过期 `pending/deferred` 的 `created_for`
   改为今天；`daily_llm` 没有像 `issue` 那样的在途唯一约束，也没有过期机制，于是只增不减。
3. **去重范围过窄**：生成时 `existing_titles` 只含本批选中的 issue 标题，不含用户已有在途待办，
   也不含近期已经生成过的 AI 建议，LLM 换个措辞就能重复入库。

## 3. 新口径（已实现，PR #384）

- **日报只认生成日**：生成明天（`targetDate`）的待办时，只取 `targetDate - 1`（23:00 生成时即当天）
  这一天的日报原文：`by-date?date=<生成日>&user_id=…`（不带 `latest`）。
  当日无日报或正文为空 → 不调用 LLM，只按 issue 规则生成；陈旧日报不再驱动 AI 延续任务。
- **AI 每日建议当日有效**（`source=daily_llm`）：
  - 08:30 `RunRollover` 时，过去日期仍 `pending` 的 `daily_llm` → `cancelled`，留在原日期，不再滚入今天；
  - 用户显式「推迟」到今天的 `daily_llm`（`status=deferred, created_for=今天`）→ 今天 `pending`
    （用户明确要保留的建议多给一天；之后若仍不处理，次日会按 pending 过期）；
  - 普通来源（`manual`、用户确认的 `llm`、`issue`）继续照旧顺延；
  - 事务内两条 UPDATE；审计 `todos.rollover` 增加 `rolled`、`expired`，`count = rolled + expired`（兼容旧看板）。
- **跨天去重**：传给 LLM 的 `existing_titles`（≤50）与 Go 侧二次去重基线 =
  选中 issue 标题 + 生成日与目标日用户个人在途待办（`scope=mine, status=open`，两日各 ≤200 条扫描；
  目标日含已被用户显式「推迟」到明天的 `deferred` 项，见 PR #389）+ 近 14 天 `daily_llm` 标题
  （`RecentLLMTitles(userID, fromDate, toDate)`，含已取消/已完成）；归一比较继续用 `normalizeTitle`。
- 未改：issue 来源 ≤8 条、LLM 补充 ≤4 条、并发 4、23:00 生成 / 23:30 清理 / 09:00 推送的调度时刻。
- 文案同步：`daily_llm` 在待办页/仪表盘来源标签由「昨日延续」改为「AI 每日建议（当日有效）」
  （en: AI daily suggestion (today only)），09:00 ntfy 推送中为「（AI 每日建议）」；应用内使用手册
  （ManualView）的生成/顺延说明改为新口径（仅当日非空日报生成、未处理 AI 建议次日过期不滚入）。

## 4. 变更与测试

- 代码：`go-server/todos/client.go`（`FetchReportForDate` 精确日期）、`generator.go`
  （生成日取数、无当日日报跳过 LLM、跨天去重、`RunRollover` 审计字段）、`repository.go`
  （事务化 `Rollover` 返回 `rolled/expired`、`RecentLLMTitles`）、`service.go`（接口）、
  `docs/api-contract.md` §3.15。
- 单测（fakes）：生成日精确请求 `2026-08-07`（目标 `2026-08-08`）；无有效日报时 LLM 调用 0 次且 issue 项照常；
  去重命中生成日在途 manual 待办与近 14 天已取消 AI 建议、只落新标题；`existing_titles` 上限 50；
  rollover：AI 旧 pending→cancelled 留原日、今日 AI pending 保留、AI/手动今日 deferred→pending、
  普通过期顺延、审计 `rolled=4/expired=1/count=5`、二次执行幂等。
- 真实 PG：`TestRepositoryRolloverAndIssueSync` 增加 AI 场景与 `RecentLLMTitles`（区间、仅 daily_llm、
  含已取消、幂等）；`gofmt` / `go vet ./todos` / `go test ./todos`（`TEST_DATABASE_URL`）全通过；CI 全绿。

## 5. 生产数据修复（2026-12-17 约 11:05 CST）

1. 部署 `1f50ee4`（`lab-server` 重建；`/health` 200）。部署时当日 08:30 的 rollover 已由旧代码
   claim 并执行，因此本次重启不会重跑 rollover（幂等 claim 防重）。
2. 受影响行先备份到生产机 `/tmp/ai_todo_repair_20261217.csv`（CSV，表头 + 60 行；
   字段 `id,title,status,priority,created_by,created_for,created_at,updated_at`）。
3. 执行：
   ```sql
   UPDATE todos SET status='cancelled', updated_at=now()
    WHERE source='daily_llm' AND status IN ('pending','deferred');
   -- UPDATE 60
   ```
4. 修复后核对：
   - `todos` 当日：`daily_llm / cancelled = 60`，`pending = 0`；此前无其他来源的今日待办；
   - `GET /api/v1/todos?date=2026-12-17&scope=all&status=open` → 0 条，0 个来源；
   - 助手内部工具 `POST /api/v1/assistant/tools/my-todos`（admin、2026-12-17）→ `items=0`；
   - `assistant` 的“今日待办”问答不再列出那 60 条伪造 AI 任务。

## 6. 上线后生产观察（2026-12-18 10:10 CST 核对，已通过）

- **2026-12-17 23:00 `todos.generate`**：`{"date":"2026-12-18","users":4,"created":0,"succeeded":4}`
  — 当日仍没有新的非空日报（`daily_reports` 自 2026-12-15 起无行），LLM 延续未调用，也没有产生
  `daily_llm` 或 issue 待办；修复前每天该时刻会新增 2–4 条 `daily_llm`。
- **2026-12-18 08:30 `todos.rollover`**：`{"date":"2026-12-18","count":0,"rolled":0,"expired":0}`
  — 新口径字段 `rolled/expired` 已出现在生产审计；因前一日没有未处理的 `daily_llm pending`，
  本次两条分支均为 0（`expired>0` 的过期分支由 `TestRunRolloverExpiresAIPendingButKeepsUserDeferred`
  与真实 PG 的 `TestRepositoryRolloverAndIssueSync` 覆盖，生产实数据待下次出现未处理 AI 建议时观察）。
- 当前 `todos`：`created_for >= 2026-12-16` 仅 2026-12-17 的 60 条 `daily_llm`（全部 `cancelled`）；
  `daily_llm` 全表 60 条 `cancelled`、0 条 `pending/deferred`；2026-12-18 无任何待办行。
- 结论：AI 每日建议已停止从陈旧日报持续生成与顺延，今日待办不再被 AI 建议塞满。若有人写出当日非空日报，
  今晚 23:00 会按新口径正常生成 ≤4 条当日有效的 AI 建议。
- 仍需下次观察：某条 `daily_llm` 在次日 08:30 仍 `pending` → `cancelled` 且 `expired>0` 的真实数据路径；
  以及有当日日报时的正常生成路径（真实 LLM）。
- 若发现某用户确实需要长期保留某条 AI 建议：可由用户在当日直接「推迟」（多保留一天）或手工新建待办；
  需要长期跟踪的应转为人工/issue 待办。

## 7. 回滚

- 代码：revert PR #384 即可（接口签名仅内部包使用）。
- 数据：如需恢复，可按备份 CSV 中 60 个 id 把 `status` 改回 `pending`；不建议（旧行是持续一个月的污染源）。
