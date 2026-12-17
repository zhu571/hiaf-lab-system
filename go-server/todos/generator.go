package todos

import (
	"context"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// 生成上限：issue ≤ 8 + LLM ≤ 4；LLM 并发上限 4。
// AI 每日建议（daily_llm）标题去重回溯 llmDedupDays 天；传给 py 的 existing_titles 上限 50（对齐 /v1/todo-daily 校验）。
const (
	maxIssueItems        = 8
	maxLLMItems          = 4
	generateParallel     = 4
	llmDedupDays         = 14
	maxLLMExistingTitles = 50
	maxOpenTodoScan      = 200
)

// RunIssueSync issue 联动：resolved/closed → 在途待办 cancelled（23:00 生成前置，0 条也写审计）。
// 终态 id 集合经注入的 issueStatusResolver 获取（两段式，todos 不直读 issues 表）。
func (s *Service) RunIssueSync(ctx context.Context) error {
	ids, err := s.resolver.TerminalIssueIDs(ctx)
	if err != nil {
		return err
	}
	count, err := s.repo.IssueSync(ids)
	if err != nil {
		return err
	}
	return s.audit.WriteSystemAudit(ctx, ActionIssueSync, map[string]any{"count": count})
}

// RunRollover 顺延归一：
//   - 普通过期 pending/deferred 待办（manual/llm 确认/issue）→ 今天 pending；
//   - 过期的 AI 每日建议（source=daily_llm 且仍 pending）→ cancelled，不随顺延滚入今天；
//   - 今天由用户显式推迟的 deferred（含 daily_llm 被用户「推迟」到今天的项）→ pending。
//
// 幂等可补跑；审计记录 {date, count=rolled+expired, rolled, expired}。
func (s *Service) RunRollover(ctx context.Context) error {
	today := s.todayStr()
	rolled, expired, err := s.repo.Rollover(today, s.now())
	if err != nil {
		return err
	}
	return s.audit.WriteSystemAudit(ctx, ActionRollover, map[string]any{
		"date": today, "count": rolled + expired, "rolled": rolled, "expired": expired,
	})
}

// GenerateForDate 生成 targetDate（明日）的待办：逐用户聚合 issue + LLM 日报延续。
// 并发上限 4；单用户失败独立跳过（不阻塞整批、不计入失败告警）；按批审计一行。
func (s *Service) GenerateForDate(ctx context.Context, targetDate string) error {
	users, err := s.snap.ActiveUsers()
	if err != nil {
		return err
	}
	sem := make(chan struct{}, generateParallel)
	var wg sync.WaitGroup
	var created, succeeded int64
	for _, u := range users {
		if ctx.Err() != nil {
			break
		}
		wg.Add(1)
		sem <- struct{}{}
		go func(u UserSnapshot) {
			defer wg.Done()
			defer func() { <-sem }()
			n, err := s.generateForUser(ctx, u, targetDate)
			if err != nil {
				// 单用户 LLM 超时/上游失败：只跳过该用户，静默处理。
				logError("generate user "+u.Username, err)
				return
			}
			atomic.AddInt64(&created, int64(n))
			atomic.AddInt64(&succeeded, 1)
		}(u)
	}
	wg.Wait()
	return s.audit.WriteSystemAudit(ctx, ActionGenerate, map[string]any{
		"date": targetDate, "users": len(users), "succeeded": succeeded, "created": created,
	})
}

func (s *Service) generateForUser(ctx context.Context, u UserSnapshot, targetDate string) (int, error) {
	target, err := time.Parse(time.DateOnly, targetDate)
	if err != nil {
		return 0, err
	}
	// 生成日 = targetDate 的前一天（23:00 为明日生成时即当天）；日报只认这一天。
	reportDate := target.AddDate(0, 0, -1).Format(time.DateOnly)

	issues, err := s.snap.OpenIssuesForUser(u.ID)
	if err != nil {
		return 0, err
	}
	inflight, err := s.repo.InflightIssueIDs(u.ID)
	if err != nil {
		return 0, err
	}
	selected := selectIssues(issues, inflight)

	// existing_titles 去重基线：选中 issue + 生成日/目标日在途个人待办 + 近 llmDedupDays 天 AI 每日建议标题
	// （含已过期/已完成），避免同一件事被换措辞反复生成、越积越多。
	existing := map[string]bool{}
	llmTitles := make([]string, 0, maxLLMExistingTitles)
	addTitle := func(title string) {
		key := normalizeTitle(title)
		if key == "" || existing[key] {
			return
		}
		existing[key] = true
		if len(llmTitles) < maxLLMExistingTitles {
			llmTitles = append(llmTitles, title)
		}
	}
	for _, iss := range selected {
		addTitle(iss.Title)
	}

	// 日报：只取生成日当天的原始日报（不再无界拉取“最新非空日报”，陈旧日报不再驱动生成）。
	report, err := s.reports.FetchReportForDate(ctx, u.ID, reportDate)
	if err != nil {
		logError("fetch report user "+u.Username, err)
		report = ""
	}
	report = strings.TrimSpace(report)

	// 在途个人待办：生成日（今天）尚未处理的 + 已被用户显式「推迟」到目标日（明天）的，
	// 两者都算已有任务，避免 LLM 对它们换措辞重复生成。
	for _, day := range []string{reportDate, targetDate} {
		open, listErr := s.repo.List(u.ID, nil, ListParams{
			Date: day, Scope: ScopeMine, Status: "open", Limit: maxOpenTodoScan,
		})
		if listErr != nil {
			logError("list open todos user "+u.Username, listErr)
			continue
		}
		for _, t := range open {
			addTitle(t.Title)
		}
	}
	fromDate := target.AddDate(0, 0, -llmDedupDays).Format(time.DateOnly)
	if recent, recentErr := s.repo.RecentLLMTitles(u.ID, fromDate, targetDate); recentErr != nil {
		logError("recent llm titles user "+u.Username, recentErr)
	} else {
		for _, title := range recent {
			addTitle(title)
		}
	}

	if len(selected) == 0 && report == "" {
		// 两源皆空跳过 LLM（省成本与超时面）。
		return 0, nil
	}

	var llmItems []LLMItem
	if report != "" {
		// 只有生成日有非空日报时才调用 LLM；无当日日报时只落 issue 规则项，不拿旧日报硬凑延续任务。
		llmItems, err = s.llm.GenerateDaily(ctx, u.ID, report, selected, llmTitles)
		if err != nil {
			// LLM 失败：静默跳过该用户延续部分（issue 规则项不受影响）。
			logError("llm generate user "+u.Username, err)
			llmItems = nil
		}
	}

	created := 0
	for _, iss := range selected {
		id := iss.ID
		ok, err := s.repo.InsertGenerated(&Todo{
			Title: cleanTitle(iss.Title), Priority: severityToPriority(iss.Severity),
			Status: StatusPending, Source: SourceIssue, CreatedBy: u.ID,
			CreatedFor: targetDate, IssueID: &id,
		})
		if err != nil {
			logError("insert issue todo user "+u.Username, err)
			continue
		}
		if ok {
			created++
		}
	}
	llmCreated := 0
	for _, item := range llmItems {
		if llmCreated >= maxLLMItems {
			break // LLM 补充项独立上限 4（方案 §2：issue ≤ 8 + LLM ≤ 4）
		}
		title := cleanTitle(item.Title)
		key := normalizeTitle(title)
		if title == "" || existing[key] {
			continue // 与 issue/在途待办/近期 AI 建议/本批已生成项重复 → 跳过
		}
		existing[key] = true
		ok, err := s.repo.InsertGenerated(&Todo{
			Title: title, Priority: clampPriority(item.Priority), Status: StatusPending,
			Source: SourceDailyLLM, CreatedBy: u.ID, CreatedFor: targetDate,
		})
		if err != nil {
			logError("insert llm todo user "+u.Username, err)
			continue
		}
		if ok {
			created++
			llmCreated++
		}
	}
	return created, nil
}

// selectIssues 取舍：过滤已在途 issue；按 severity 降序（high>medium>low）、同 severity 按 occurred_at 新→旧；取前 8。
func selectIssues(issues []IssueSnapshot, inflight map[string]bool) []IssueSnapshot {
	out := make([]IssueSnapshot, 0, len(issues))
	for _, iss := range issues {
		if inflight[iss.ID] {
			continue
		}
		out = append(out, iss)
	}
	sort.SliceStable(out, func(i, j int) bool {
		wi, wj := severityWeight(out[i].Severity), severityWeight(out[j].Severity)
		if wi != wj {
			return wi > wj
		}
		return out[i].OccurredAt.After(out[j].OccurredAt)
	})
	if len(out) > maxIssueItems {
		out = out[:maxIssueItems]
	}
	return out
}

func severityWeight(severity string) int {
	switch severity {
	case "critical", "high":
		return 3
	case "low":
		return 1
	default:
		return 2
	}
}

func sortedTitles(set map[string]bool) []string {
	out := make([]string, 0, len(set))
	for t := range set {
		out = append(out, t)
	}
	sort.Strings(out)
	return out
}
