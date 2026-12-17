package todos

import (
	"context"
	"errors"
	"testing"
	"time"
)

func auditInt(v any) int64 {
	switch n := v.(type) {
	case int:
		return int64(n)
	case int64:
		return n
	case float64:
		return int64(n)
	}
	return -1
}

func TestSelectIssues(t *testing.T) {
	base := time.Date(2026, 8, 7, 10, 0, 0, 0, testLoc)
	iss := func(id, sev string, day int) IssueSnapshot {
		return IssueSnapshot{ID: id, Title: "i" + id, Severity: sev, OccurredAt: base.AddDate(0, 0, day)}
	}
	issues := []IssueSnapshot{
		iss("1", "low", -3),
		iss("2", "high", -1),
		iss("3", "critical", -5),
		iss("4", "medium", 0),
	}
	inflight := map[string]bool{"2": true}

	got := selectIssues(issues, inflight)
	// 在途 2 被跳过；排序 critical > high > medium > low，同 severity 按 occurred_at 新→旧
	if len(got) != 3 {
		t.Fatalf("expected 3, got %d: %+v", len(got), got)
	}
	if got[0].ID != "3" || got[1].ID != "4" || got[2].ID != "1" {
		t.Fatalf("unexpected order: %+v", got)
	}

	// >8 取舍
	many := make([]IssueSnapshot, 0, 12)
	for i := 0; i < 12; i++ {
		many = append(many, iss(string(rune('a'+i)), "medium", -i))
	}
	got = selectIssues(many, map[string]bool{})
	if len(got) != maxIssueItems {
		t.Fatalf("expected %d, got %d", maxIssueItems, len(got))
	}
}

func TestGenerateForUserIssueOnly(t *testing.T) {
	d := newTestDeps()
	u := UserSnapshot{ID: "u1", Username: "alice"}
	base := time.Date(2026, 8, 7, 10, 0, 0, 0, testLoc)
	d.snap.issues["u1"] = []IssueSnapshot{
		{ID: "iss1", Title: "真空度异常", Severity: "high", OccurredAt: base},
		{ID: "iss2", Title: "低温阀渗漏", Severity: "low", OccurredAt: base},
	}
	d.llm.dailyResp = []LLMItem{{Title: "延续任务", Priority: PriorityMedium}}
	d.reports.report = "今日日报：完成真空度异常排查，继续整理测试数据。"
	svc := d.service()

	// 有 issue + 生成日有日报 → LLM 也调
	n, err := svc.generateForUser(context.Background(), u, "2026-08-08")
	if err != nil {
		t.Fatal(err)
	}
	if n != 3 {
		t.Fatalf("expected 3 created, got %d", n)
	}
	if d.llm.dailyCalls != 1 {
		t.Fatalf("expected 1 llm call, got %d", d.llm.dailyCalls)
	}
	if d.reports.lastDate != "2026-08-07" {
		t.Fatalf("report must be fetched for generation day 2026-08-07, got %q", d.reports.lastDate)
	}
	// issue 映射 high→high、low→low
	var highSeen, lowSeen bool
	for _, todo := range d.repo.todos {
		if todo.IssueID != nil && *todo.IssueID == "iss1" {
			highSeen = todo.Priority == PriorityHigh
		}
		if todo.IssueID != nil && *todo.IssueID == "iss2" {
			lowSeen = todo.Priority == PriorityLow
		}
	}
	if !highSeen || !lowSeen {
		t.Fatalf("severity→priority mapping failed: high=%v low=%v", highSeen, lowSeen)
	}
}

func TestGenerateForUserLLMCappedAtFour(t *testing.T) {
	d := newTestDeps()
	d.reports.report = "昨日做了 rf 匹配"
	items := make([]LLMItem, 0, 6)
	for _, title := range []string{"事项1", "事项2", "事项3", "事项4", "事项5", "事项6"} {
		items = append(items, LLMItem{Title: title, Priority: PriorityMedium})
	}
	d.llm.dailyResp = items
	svc := d.service()

	n, err := svc.generateForUser(context.Background(), UserSnapshot{ID: "u1"}, "2026-08-08")
	if err != nil {
		t.Fatal(err)
	}
	// LLM 补充项独立封顶 4（方案 §2：issue ≤ 8 + LLM ≤ 4）
	if n != maxLLMItems {
		t.Fatalf("LLM items must be capped at %d, got %d", maxLLMItems, n)
	}
	if d.reports.lastDate != "2026-08-07" {
		t.Fatalf("report date = %q, want generation day 2026-08-07", d.reports.lastDate)
	}
}

func TestGenerateForUserSkipsLLMWithoutFreshReport(t *testing.T) {
	d := newTestDeps()
	base := time.Date(2026, 8, 7, 10, 0, 0, 0, testLoc)
	d.snap.issues["u1"] = []IssueSnapshot{{ID: "iss1", Title: "真空度异常", Severity: "high", OccurredAt: base}}
	d.reports.report = "   " // 生成日无有效日报（陈旧日报不再兜底）
	d.llm.dailyResp = []LLMItem{{Title: "不应生成", Priority: PriorityMedium}}
	svc := d.service()

	n, err := svc.generateForUser(context.Background(), UserSnapshot{ID: "u1"}, "2026-08-08")
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("expected only the issue-derived todo, got %d", n)
	}
	if d.llm.dailyCalls != 0 {
		t.Fatalf("LLM must be skipped when no report on generation day, got %d calls", d.llm.dailyCalls)
	}
	for _, todo := range d.repo.todos {
		if todo.Source == SourceDailyLLM {
			t.Fatalf("no LLM todo may be created without fresh report: %+v", todo)
		}
	}
}

func TestGenerateForUserDedupAgainstOpenTodosAndRecentAI(t *testing.T) {
	d := newTestDeps()
	svc := d.service()
	// 生成日在途个人待办（manual）
	if _, err := d.repo.Create(&Todo{Title: "整理测试数据", Priority: PriorityMedium, Status: StatusPending,
		Source: SourceManual, CreatedBy: "u1", CreatedFor: "2026-08-07"}); err != nil {
		t.Fatal(err)
	}
	// 已被用户「推迟」到目标日（明天）的在途待办（deferred 也属于 open 口径）
	if _, err := d.repo.Create(&Todo{Title: "复测样品", Priority: PriorityMedium, Status: StatusDeferred,
		Source: SourceManual, CreatedBy: "u1", CreatedFor: "2026-08-08"}); err != nil {
		t.Fatal(err)
	}
	// 近期（14 天窗口内）已过期/取消的 AI 建议
	if _, err := d.repo.Create(&Todo{Title: "撰写阶段报告", Priority: PriorityMedium, Status: StatusCancelled,
		Source: SourceDailyLLM, CreatedBy: "u1", CreatedFor: "2026-08-06"}); err != nil {
		t.Fatal(err)
	}
	d.reports.report = "今日日报：整理测试数据并撰写报告。"
	d.llm.dailyResp = []LLMItem{
		{Title: "整理测试数据", Priority: PriorityHigh},   // 与在途 manual 待办重复
		{Title: "撰写阶段报告", Priority: PriorityMedium}, // 与近期 AI 建议重复
		{Title: "复测样品", Priority: PriorityMedium},   // 与已推迟到明天的待办重复
		{Title: "真正的新任务", Priority: PriorityLow},
	}

	n, err := svc.generateForUser(context.Background(), UserSnapshot{ID: "u1"}, "2026-08-08")
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("expected only 1 new LLM todo after dedupe, got %d", n)
	}
	existing := map[string]bool{}
	for _, title := range d.llm.lastExisting {
		existing[title] = true
	}
	if !existing["整理测试数据"] || !existing["撰写阶段报告"] || !existing["复测样品"] {
		t.Fatalf("existing_titles sent to LLM missing open/recent/deferred titles: %v", d.llm.lastExisting)
	}
	if len(d.llm.lastExisting) > maxLLMExistingTitles {
		t.Fatalf("existing_titles must be capped at %d, got %d", maxLLMExistingTitles, len(d.llm.lastExisting))
	}
}

func TestGenerateForUserTwoSourcesEmptySkipsLLM(t *testing.T) {
	d := newTestDeps()
	d.snap.issues["u1"] = nil
	d.reports.report = ""
	svc := d.service()

	n, err := svc.generateForUser(context.Background(), UserSnapshot{ID: "u1"}, "2026-08-08")
	if err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("expected 0, got %d", n)
	}
	if d.llm.dailyCalls != 0 {
		t.Fatalf("LLM must be skipped when both sources empty, got %d calls", d.llm.dailyCalls)
	}
}

func TestGenerateForUserLLMFailureKeepsIssues(t *testing.T) {
	d := newTestDeps()
	base := time.Date(2026, 8, 7, 10, 0, 0, 0, testLoc)
	d.snap.issues["u1"] = []IssueSnapshot{{ID: "iss1", Title: "真空度异常", Severity: "high", OccurredAt: base}}
	d.reports.report = "今日日报：真空度异常仍需继续排查。"
	d.llm.dailyErr = errors.New("LLM 超时")
	svc := d.service()

	n, err := svc.generateForUser(context.Background(), UserSnapshot{ID: "u1"}, "2026-08-08")
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("issue items must survive LLM failure, got %d", n)
	}
}

func TestGenerateForUserExistingTitleDedup(t *testing.T) {
	d := newTestDeps()
	base := time.Date(2026, 8, 7, 10, 0, 0, 0, testLoc)
	// issue 标题 "真空 异常"；LLM 返回同标题不同空白/大小写 → 跳过
	d.snap.issues["u1"] = []IssueSnapshot{{ID: "iss1", Title: "真空  异常", Severity: "medium", OccurredAt: base}}
	d.reports.report = "今日日报：继续处理真空异常。"
	d.llm.dailyResp = []LLMItem{
		{Title: "真空 异常", Priority: PriorityHigh}, // normalize 后与 issue 重复
		{Title: "新任务", Priority: PriorityLow},
		{Title: "新任务", Priority: PriorityMedium}, // 与上一条重复
	}
	svc := d.service()

	n, err := svc.generateForUser(context.Background(), UserSnapshot{ID: "u1"}, "2026-08-08")
	if err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Fatalf("expected 2 created (1 issue + 1 llm), got %d", n)
	}
	// LLM 非法 priority clamp
	var llmTodo *Todo
	for _, todo := range d.repo.todos {
		if todo.Source == SourceDailyLLM {
			llmTodo = todo
		}
	}
	if llmTodo == nil {
		t.Fatal("no llm todo created")
	}
	if llmTodo.Priority != PriorityLow {
		t.Fatalf("llm priority not preserved: %s", llmTodo.Priority)
	}
}

func TestGenerateForUserInflightIssueSkipped(t *testing.T) {
	d := newTestDeps()
	base := time.Date(2026, 8, 7, 10, 0, 0, 0, testLoc)
	d.snap.issues["u1"] = []IssueSnapshot{{ID: "iss1", Title: "真空度异常", Severity: "high", OccurredAt: base}}
	// 已有在途待办（同 issue）
	d.repo.inflightOverride = map[string]bool{"iss1": true}
	svc := d.service()

	n, err := svc.generateForUser(context.Background(), UserSnapshot{ID: "u1"}, "2026-08-08")
	if err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("inflight issue must be skipped, got %d", n)
	}
}

func TestGenerateForDatePerUserFailureIndependent(t *testing.T) {
	d := newTestDeps()
	base := time.Date(2026, 8, 7, 10, 0, 0, 0, testLoc)
	d.snap.users = []UserSnapshot{{ID: "u1", Username: "a"}, {ID: "u2", Username: "b"}, {ID: "u3", Username: "c"}}
	d.snap.issues["u1"] = []IssueSnapshot{{ID: "iss1", Title: "任务一", Severity: "high", OccurredAt: base}}
	d.snap.issues["u2"] = []IssueSnapshot{{ID: "iss2", Title: "任务二", Severity: "high", OccurredAt: base}}
	d.snap.issues["u3"] = []IssueSnapshot{{ID: "iss3", Title: "任务三", Severity: "high", OccurredAt: base}}
	d.snap.activeUsersErr = nil
	// u2 的 issue 聚合失败 → 只跳过 u2，不阻塞整批；u1/u3 的 LLM 失败只静默跳过延续部分
	d.snap.issuesErr = map[string]error{"u2": errors.New("snapshot 失败")}
	d.llm.dailyErr = errors.New("LLM 超时")
	d.llm.dailyResp = nil
	svc := d.service()

	if err := svc.GenerateForDate(context.Background(), "2026-08-08"); err != nil {
		t.Fatal(err)
	}
	if got := auditInt(d.audit.lastDetail()["succeeded"]); got != 2 {
		t.Fatalf("expected 2 succeeded, got %v", got)
	}
	if got := auditInt(d.audit.lastDetail()["created"]); got != 2 {
		t.Fatalf("expected 2 created (u1/u3 issue items), got %v", got)
	}
}

func TestGenerateForDateConcurrencyLimit(t *testing.T) {
	d := newTestDeps()
	// 生成上限 4：并发插桩难以直接断言，这里验证多用户整体完成 + 审计一行
	for i := 0; i < 10; i++ {
		uid := string(rune('a' + i))
		d.snap.users = append(d.snap.users, UserSnapshot{ID: uid})
		base := time.Date(2026, 8, 7, 10, 0, 0, 0, testLoc)
		d.snap.issues[uid] = []IssueSnapshot{{ID: "iss" + uid, Title: "任务" + uid, Severity: "medium", OccurredAt: base}}
	}
	if err := d.service().GenerateForDate(context.Background(), "2026-08-08"); err != nil {
		t.Fatal(err)
	}
	if got := auditInt(d.audit.lastDetail()["users"]); got != 10 {
		t.Fatalf("expected 10 users, got %v", got)
	}
	if len(d.audit.actions) != 1 || d.audit.actions[0] != ActionGenerate {
		t.Fatalf("expected one generate audit row, got %v", d.audit.actions)
	}
}

func TestRunIssueSync(t *testing.T) {
	d := newTestDeps()
	// 在途待办关联已 resolved issue → cancelled，且 completed_at 为空
	d.resolver.terminalIDs["iss1"] = true
	svc := d.service()
	svc.Create("u1", "member", CreateRequest{Title: "x"}) // 无 issue
	item, err := svc.Create("u1", "member", CreateRequest{Title: "y"})
	if err != nil {
		t.Fatal(err)
	}
	iid := "iss1"
	d.repo.todos[item.ID].IssueID = &iid

	if err := svc.RunIssueSync(context.Background()); err != nil {
		t.Fatal(err)
	}
	got, _ := d.repo.GetByID(item.ID)
	if got.Status != StatusCancelled || got.CompletedAt != nil || got.CompletedBy != nil {
		t.Fatalf("issue sync failed: %+v", got)
	}
	if got := auditInt(d.audit.lastDetail()["count"]); got != 1 {
		t.Fatalf("expected count 1, got %v", got)
	}
	// 幂等：重复执行不再计入
	if err := svc.RunIssueSync(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := auditInt(d.audit.lastDetail()["count"]); got != 0 {
		t.Fatalf("issue sync must be idempotent, count = %v", got)
	}
}

func TestRunIssueSyncNonTerminalUntouched(t *testing.T) {
	d := newTestDeps()
	// resolver 不返回该 issue → 在途待办保持 pending
	svc := d.service()
	item, err := svc.Create("u1", "member", CreateRequest{Title: "y"})
	if err != nil {
		t.Fatal(err)
	}
	iid := "iss-not-terminal"
	d.repo.todos[item.ID].IssueID = &iid

	if err := svc.RunIssueSync(context.Background()); err != nil {
		t.Fatal(err)
	}
	got, _ := d.repo.GetByID(item.ID)
	if got.Status != StatusPending {
		t.Fatalf("non-terminal issue todo must stay pending, got %+v", got)
	}
	if got := auditInt(d.audit.lastDetail()["count"]); got != 0 {
		t.Fatalf("expected count 0, got %v", got)
	}
}

func TestRunIssueSyncResolverError(t *testing.T) {
	d := newTestDeps()
	d.resolver.err = errors.New("resolver down")
	if err := d.service().RunIssueSync(context.Background()); err == nil {
		t.Fatal("expected resolver error to propagate")
	}
	if d.repo.issueSyncCalls != 0 {
		t.Fatal("repo.IssueSync must not be called when resolver fails")
	}
}

func TestRunRolloverAudit(t *testing.T) {
	d := newTestDeps()
	svc := d.service()
	created, _ := svc.Create("u1", "member", CreateRequest{Title: "x"})
	d.repo.todos[created.ID].CreatedFor = "2026-08-01"

	if err := svc.RunRollover(context.Background()); err != nil {
		t.Fatal(err)
	}
	detail := d.audit.lastDetail()
	if auditInt(detail["count"]) != 1 || detail["date"] != "2026-08-07" {
		t.Fatalf("unexpected rollover audit: %v", detail)
	}
}

func TestRunRolloverExpiresAIPendingButKeepsUserDeferred(t *testing.T) {
	d := newTestDeps()
	svc := d.service()
	seed := func(title, source, status, createdFor string) *Todo {
		item, err := d.repo.Create(&Todo{Title: title, Priority: PriorityMedium, Status: status,
			Source: source, CreatedBy: "u1", CreatedFor: createdFor})
		if err != nil {
			t.Fatal(err)
		}
		return item
	}
	manualOld := seed("手动过期", SourceManual, StatusPending, "2026-08-06")
	issueOld := seed("issue过期", SourceIssue, StatusPending, "2026-08-06")
	aiOld := seed("AI旧建议", SourceDailyLLM, StatusPending, "2026-08-06")
	aiToday := seed("AI今日建议", SourceDailyLLM, StatusPending, "2026-08-07")
	aiDeferred := seed("AI用户推迟", SourceDailyLLM, StatusDeferred, "2026-08-07")
	manualDeferred := seed("手动推迟", SourceManual, StatusDeferred, "2026-08-07")

	if err := svc.RunRollover(context.Background()); err != nil {
		t.Fatal(err)
	}
	get := func(id string) *Todo {
		it, _ := d.repo.GetByID(id)
		return it
	}
	for _, id := range []string{manualOld.ID, issueOld.ID, aiDeferred.ID, manualDeferred.ID} {
		if it := get(id); it.Status != StatusPending || it.CreatedFor != "2026-08-07" {
			t.Fatalf("todo %s must roll to today pending: %+v", it.Title, it)
		}
	}
	if it := get(aiOld.ID); it.Status != StatusCancelled || it.CreatedFor != "2026-08-06" {
		t.Fatalf("expired AI suggestion must be cancelled on its own day: %+v", it)
	}
	if it := get(aiToday.ID); it.Status != StatusPending || it.CreatedFor != "2026-08-07" {
		t.Fatalf("today's AI suggestion must stay pending today: %+v", it)
	}
	detail := d.audit.lastDetail()
	if auditInt(detail["rolled"]) != 4 || auditInt(detail["expired"]) != 1 || auditInt(detail["count"]) != 5 {
		t.Fatalf("rollover audit = %v", detail)
	}
	// 幂等：再次 rollover 无新增变化。
	if err := svc.RunRollover(context.Background()); err != nil {
		t.Fatal(err)
	}
	if auditInt(d.audit.lastDetail()["count"]) != 0 {
		t.Fatalf("second rollover must be no-op, audit=%v", d.audit.lastDetail())
	}
}

func TestRunCleanupAudit(t *testing.T) {
	d := newTestDeps()
	svc := d.service()
	created, _ := svc.Create("u1", "member", CreateRequest{Title: "旧任务"})
	d.repo.todos[created.ID].CreatedFor = "2026-06-01"
	d.repo.todos[created.ID].Status = StatusDone

	if err := svc.RunCleanup(context.Background()); err != nil {
		t.Fatal(err)
	}
	detail := d.audit.lastDetail()
	if auditInt(detail["done_cancelled"]) != 1 || auditInt(detail["inflight"]) != 0 {
		t.Fatalf("unexpected cleanup audit: %v", detail)
	}
	if d.repo.lastCleanupCreatedFor != "2026-07-08" {
		t.Fatalf("expected 30-day cutoff 2026-07-08, got %s", d.repo.lastCleanupCreatedFor)
	}
}
