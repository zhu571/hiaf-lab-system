package assistant

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	_ "github.com/lib/pq"
	"github.com/zhu571/hiaf-lab-system/go-server/auth"
)

const (
	dbTestUserID    = "00000000-0000-0000-0000-00000000a501"
	dbTestOtherID   = "00000000-0000-0000-0000-00000000a502"
	dbTestSessionID = "00000000-0000-0000-0000-00000000a510"
)

func openAssistantTestDB(t *testing.T) *sql.DB {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	for _, u := range []struct{ id, name string }{
		{dbTestUserID, "assistant_dbtest_owner"},
		{dbTestOtherID, "assistant_dbtest_other"},
	} {
		if _, err := db.Exec(
			`INSERT INTO users (id, username, password_hash, display_name, role, must_change_pw, disabled)
			 VALUES ($1, $2, 'x', 'Assistant DB Test', 'member', false, false)
			 ON CONFLICT (id) DO NOTHING`, u.id, u.name); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		_, _ = db.Exec(`DELETE FROM assistant_sessions WHERE user_id IN ($1, $2)`, dbTestUserID, dbTestOtherID)
		_, _ = db.Exec(`DELETE FROM assistant_usage WHERE user_id IN ($1, $2)`, dbTestUserID, dbTestOtherID)
		_, _ = db.Exec(`DELETE FROM users WHERE id IN ($1, $2)`, dbTestUserID, dbTestOtherID)
	})
	return db
}

type fakeReplier struct{}

func (fakeReplier) Reply(context.Context, []Message) (string, error) { return "fake answer", nil }

type usageThenErrorReplier struct{}

func (usageThenErrorReplier) Reply(ctx context.Context, _ []Message) (string, error) {
	if sink := usageSinkFromContext(ctx); sink != nil {
		sink.InputTokens = 7
		sink.OutputTokens = 3
	}
	return "", errors.New("upstream dropped")
}

func TestDBFailedRunPersistsReportedTokenUsage(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	svc.SetReplier(usageThenErrorReplier{})
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "失败用量"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if _, err := svc.StartRun(ctx, dbTestUserID, sess.ID, "会失败的问题"); !errors.Is(err, ErrUpstream) {
		t.Fatalf("StartRun err = %v, want ErrUpstream", err)
	}
	var status, model, promptVersion string
	var inputTokens, outputTokens int
	if err := db.QueryRow(`SELECT status, input_tokens, output_tokens, model, prompt_version FROM assistant_runs WHERE session_id = $1 ORDER BY started_at DESC LIMIT 1`, sess.ID).
		Scan(&status, &inputTokens, &outputTokens, &model, &promptVersion); err != nil {
		t.Fatalf("query run: %v", err)
	}
	if status != "failed" || inputTokens != 7 || outputTokens != 3 || model != "py-agent" || promptVersion != "assistant-chat-v1" {
		t.Fatalf("run status/tokens/model/prompt = %s/%d/%d/%s/%s, want failed/7/3/py-agent/assistant-chat-v1",
			status, inputTokens, outputTokens, model, promptVersion)
	}
	usage, err := svc.Usage(ctx, dbTestUserID)
	if err != nil {
		t.Fatalf("Usage: %v", err)
	}
	if usage.Runs != 1 || usage.InputTokens != 7 || usage.OutputTokens != 3 {
		t.Fatalf("usage = %+v, want runs=1 input=7 output=3", usage)
	}
}

func TestDBSaveRunTokensWritesSnapshotAndAccumulatesUsage(t *testing.T) {
	db := openAssistantTestDB(t)
	repo := NewRepository(db)
	svc := NewService(repo)
	ctx := context.Background()
	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "统一 token 落库"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	userMsg, err := svc.AddMessage(ctx, dbTestUserID, sess.ID, "问题")
	if err != nil || userMsg == nil {
		t.Fatalf("AddMessage: %v", err)
	}
	run := &Run{SessionID: sess.ID, UserID: dbTestUserID, Model: "py-agent", PromptVersion: "assistant-chat-v1"}
	if err := repo.CreateRun(ctx, run); err != nil {
		t.Fatalf("CreateRun: %v", err)
	}
	// 先模拟 failed 路径回填 7/3，再模拟 done 路径最终快照 1/1：run 行保存最新快照，当日 usage 累加两次。
	svc.saveRunTokens(ctx, run.ID, dbTestUserID, "failed", TokenUsage{InputTokens: 7, OutputTokens: 3})
	// 零 token 快照应跳过，不改 run 与 usage。
	svc.saveRunTokens(ctx, run.ID, dbTestUserID, "failed", TokenUsage{})
	svc.saveRunTokens(ctx, run.ID, dbTestUserID, "done", TokenUsage{InputTokens: 1, OutputTokens: 1})
	var inputTokens, outputTokens int
	if err := db.QueryRow(`SELECT input_tokens, output_tokens FROM assistant_runs WHERE id = $1::uuid`, run.ID).
		Scan(&inputTokens, &outputTokens); err != nil {
		t.Fatalf("query run tokens: %v", err)
	}
	if inputTokens != 1 || outputTokens != 1 {
		t.Fatalf("run tokens = %d/%d, want latest snapshot 1/1", inputTokens, outputTokens)
	}
	usage, err := repo.TodayUsage(ctx, dbTestUserID)
	if err != nil {
		t.Fatalf("TodayUsage: %v", err)
	}
	if usage.InputTokens != 8 || usage.OutputTokens != 4 {
		t.Fatalf("usage tokens = %d/%d, want accumulated 8/4", usage.InputTokens, usage.OutputTokens)
	}
}

func TestDBPlaceholderRunKeepsPlaceholderMetadata(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db)) // 未注入 replier：应走占位回复路径
	ctx := context.Background()
	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "占位元数据"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	res, err := svc.StartRun(ctx, dbTestUserID, sess.ID, "记录一条占位回答")
	if err != nil {
		t.Fatalf("StartRun: %v", err)
	}
	var model, promptVersion string
	if err := db.QueryRow(`SELECT model, prompt_version FROM assistant_runs WHERE id = $1`, res.Run.ID).Scan(&model, &promptVersion); err != nil {
		t.Fatalf("query run metadata: %v", err)
	}
	if model != "placeholder" || promptVersion != "assistant-placeholder-v1" {
		t.Fatalf("metadata = %s/%s, want placeholder/assistant-placeholder-v1", model, promptVersion)
	}
	if res.Run.Model != "placeholder" || res.Run.PromptVersion != "assistant-placeholder-v1" {
		t.Fatalf("result metadata = %s/%s", res.Run.Model, res.Run.PromptVersion)
	}
}

func TestDBCancelledPlaceholderRunKeepsPlaceholderMetadata(t *testing.T) {
	db := openAssistantTestDB(t)
	repo := NewRepository(db)
	svc := NewService(repo) // 未注入 replier
	ctx := context.Background()
	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "取消占位元数据"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	userMsg, err := svc.AddMessage(ctx, dbTestUserID, sess.ID, "请生成回答")
	if err != nil {
		t.Fatalf("AddMessage: %v", err)
	}
	run := &Run{SessionID: sess.ID, UserID: dbTestUserID, Model: "placeholder", PromptVersion: "assistant-placeholder-v1"}
	if err := repo.CreateRun(ctx, run); err != nil {
		t.Fatalf("CreateRun: %v", err)
	}
	res, err := svc.finishCancelledRun(ctx, sess.ID, run, userMsg, "部分回答", TokenUsage{InputTokens: 5, OutputTokens: 2})
	if !errors.Is(err, ErrCancelled) {
		t.Fatalf("finishCancelledRun err = %v, want ErrCancelled", err)
	}
	if res.Run.Model != "placeholder" || res.Run.PromptVersion != "assistant-placeholder-v1" {
		t.Fatalf("result metadata = %s/%s, want placeholder/assistant-placeholder-v1", res.Run.Model, res.Run.PromptVersion)
	}
	var status, model, promptVersion string
	var inputTokens, outputTokens int
	if err := db.QueryRow(`SELECT status, model, prompt_version, input_tokens, output_tokens FROM assistant_runs WHERE id = $1`, run.ID).
		Scan(&status, &model, &promptVersion, &inputTokens, &outputTokens); err != nil {
		t.Fatalf("query cancelled run: %v", err)
	}
	if status != "cancelled" || model != "placeholder" || promptVersion != "assistant-placeholder-v1" || inputTokens != 5 || outputTokens != 2 {
		t.Fatalf("run = %s/%s/%s/%d/%d, want cancelled/placeholder/assistant-placeholder-v1/5/2",
			status, model, promptVersion, inputTokens, outputTokens)
	}
	usage, err := repo.TodayUsage(ctx, dbTestUserID)
	if err != nil {
		t.Fatalf("TodayUsage: %v", err)
	}
	if usage.InputTokens != 5 || usage.OutputTokens != 2 {
		t.Fatalf("usage = %+v, want input=5 output=2", usage)
	}
}

func TestDBServiceSessionLifecycle(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "测试会话"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if sess.ID == "" || sess.UserID != dbTestUserID || sess.Title != "测试会话" {
		t.Fatalf("unexpected session: %+v", sess)
	}

	// 其他用户不可见、不可写。
	if _, err := svc.Get(ctx, dbTestOtherID, sess.ID); err != ErrNotFound {
		t.Fatalf("other Get err = %v", err)
	}
	if _, err := svc.AddMessage(ctx, dbTestOtherID, sess.ID, "hijack"); err != ErrNotFound {
		t.Fatalf("other AddMessage err = %v", err)
	}

	msg, err := svc.AddMessage(ctx, dbTestUserID, sess.ID, "你好，帮我查一下上周的测试数据")
	if err != nil {
		t.Fatalf("AddMessage: %v", err)
	}
	if msg.Role != "user" || msg.Content == "" {
		t.Fatalf("unexpected message: %+v", msg)
	}
	msgs, err := svc.Messages(ctx, dbTestUserID, sess.ID)
	if err != nil || len(msgs) != 1 {
		t.Fatalf("Messages = %v, %v", msgs, err)
	}
	title := "改名后的会话"
	if _, err := svc.Update(ctx, dbTestUserID, sess.ID, UpdateSessionRequest{Title: &title}); err != nil {
		t.Fatalf("Update: %v", err)
	}
	// run 骨架：用户消息 + assistant 消息，run 完成。
	svc.SetReplier(fakeReplier{})
	runResult, err := svc.StartRun(ctx, dbTestUserID, sess.ID, "再问一次")
	if err != nil {
		t.Fatalf("StartRun: %v", err)
	}
	var runModel, runPrompt string
	if err := db.QueryRow(`SELECT model, prompt_version FROM assistant_runs WHERE id = $1`, runResult.Run.ID).Scan(&runModel, &runPrompt); err != nil {
		t.Fatalf("query run metadata: %v", err)
	}
	if runModel != "py-agent" || runPrompt != "assistant-chat-v1" {
		t.Fatalf("run metadata = %s/%s, want py-agent/assistant-chat-v1", runModel, runPrompt)
	}
	if runResult.Run.Status != "done" || len(runResult.Messages) != 2 {
		t.Fatalf("unexpected run result: %+v", runResult)
	}
	if runResult.Messages[1].Role != "assistant" || runResult.Messages[1].Content != "fake answer" {
		t.Fatalf("unexpected assistant message: %+v", runResult.Messages[1])
	}
	if usage, err := svc.Usage(ctx, dbTestUserID); err != nil || usage.Runs < 1 {
		t.Fatalf("usage = %+v, err = %v", usage, err)
	}

	if err := svc.Archive(ctx, dbTestUserID, sess.ID); err != nil {
		t.Fatalf("Archive: %v", err)
	}
	list, err := svc.List(ctx, dbTestUserID, statusArchived, "", 10)
	if err != nil || len(list) == 0 {
		t.Fatalf("archived list = %v, %v", list, err)
	}
}

func TestDBServiceMessagesPage(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "消息分页测试"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	ids := make([]string, 0, 5)
	for i := 0; i < 5; i++ {
		m, err := svc.AddMessage(ctx, dbTestUserID, sess.ID, fmt.Sprintf("消息%d", i))
		if err != nil {
			t.Fatalf("AddMessage %d: %v", i, err)
		}
		ids = append(ids, m.ID)
	}
	// 固定时间，避免同一事务时间戳并列影响顺序断言。
	for i, id := range ids {
		if _, err := db.Exec(`UPDATE assistant_messages SET created_at = $2 WHERE id = $1::uuid`,
			id, time.Date(2026, 1, 1, 0, 0, i, 0, time.UTC)); err != nil {
			t.Fatalf("set created_at %d: %v", i, err)
		}
	}
	contents := func(msgs []Message) []string {
		out := make([]string, 0, len(msgs))
		for _, m := range msgs {
			out = append(out, m.Content)
		}
		return out
	}

	latest, err := svc.MessagesPage(ctx, dbTestUserID, sess.ID, 2, "")
	if err != nil {
		t.Fatalf("MessagesPage latest: %v", err)
	}
	if got := strings.Join(contents(latest.Items), ","); got != "消息3,消息4" || !latest.HasMore {
		t.Fatalf("latest = %v hasMore=%v, want [消息3 消息4] true", contents(latest.Items), latest.HasMore)
	}
	older, err := svc.MessagesPage(ctx, dbTestUserID, sess.ID, 2, latest.Items[0].ID)
	if err != nil {
		t.Fatalf("MessagesPage older: %v", err)
	}
	if got := strings.Join(contents(older.Items), ","); got != "消息1,消息2" || !older.HasMore {
		t.Fatalf("older = %v hasMore=%v, want [消息1 消息2] true", contents(older.Items), older.HasMore)
	}
	oldest, err := svc.MessagesPage(ctx, dbTestUserID, sess.ID, 2, older.Items[0].ID)
	if err != nil {
		t.Fatalf("MessagesPage oldest: %v", err)
	}
	if got := strings.Join(contents(oldest.Items), ","); got != "消息0" || oldest.HasMore {
		t.Fatalf("oldest = %v hasMore=%v, want [消息0] false", contents(oldest.Items), oldest.HasMore)
	}
	empty, err := svc.MessagesPage(ctx, dbTestUserID, sess.ID, 2, oldest.Items[0].ID)
	if err != nil || len(empty.Items) != 0 || empty.HasMore {
		t.Fatalf("empty page = %+v err=%v", empty, err)
	}
	// 缺省 limit 且传 before：使用默认分页大小 100，返回更早的全部 4 条。
	beforeDefault, err := svc.MessagesPage(ctx, dbTestUserID, sess.ID, 0, latest.Items[1].ID)
	if err != nil || len(beforeDefault.Items) != 4 || beforeDefault.HasMore {
		t.Fatalf("default page = %v err=%v", contents(beforeDefault.Items), err)
	}
	// 完全不带分页参数：保持旧行为返回全部消息（正序）。
	legacy, err := svc.MessagesPage(ctx, dbTestUserID, sess.ID, 0, "")
	if err != nil || len(legacy.Items) != 5 || legacy.HasMore {
		t.Fatalf("legacy = %v err=%v", contents(legacy.Items), err)
	}
	if got := strings.Join(contents(legacy.Items), ","); got != "消息0,消息1,消息2,消息3,消息4" {
		t.Fatalf("legacy order = %s", got)
	}
	if _, err := svc.MessagesPage(ctx, dbTestOtherID, sess.ID, 2, ""); err != ErrNotFound {
		t.Fatalf("other user err = %v, want ErrNotFound", err)
	}
	if _, err := svc.MessagesPage(ctx, dbTestUserID, sess.ID, 2, "not-a-uuid"); err != ErrInvalid {
		t.Fatalf("bad before err = %v, want ErrInvalid", err)
	}
}

func TestDBTieBreakOrdering(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	ctx := context.Background()

	// 会话分页排序键（created_at/last_message_at）完全相同的两条会话：按 id DESC 稳定排序，
	// 逐页 offset 不会因并列顺序不稳定而重复/漏项。
	s1, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "并列会话1"})
	if err != nil {
		t.Fatalf("Create s1: %v", err)
	}
	s2, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "并列会话2"})
	if err != nil {
		t.Fatalf("Create s2: %v", err)
	}
	tie := time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC)
	if _, err := db.Exec(
		`UPDATE assistant_sessions SET created_at = $3, last_message_at = NULL WHERE id IN ($1::uuid, $2::uuid)`,
		s1.ID, s2.ID, tie); err != nil {
		t.Fatalf("tie session timestamps: %v", err)
	}
	high, low := s1.ID, s2.ID
	if high < low {
		high, low = low, high
	}
	page1, err := svc.ListPage(ctx, dbTestUserID, statusActive, "", 1, 0)
	if err != nil || len(page1) != 1 || page1[0].ID != high {
		t.Fatalf("ListPage offset 0 = %+v err=%v, want ID %s", page1, err, high)
	}
	page2, err := svc.ListPage(ctx, dbTestUserID, statusActive, "", 1, 1)
	if err != nil || len(page2) != 1 || page2[0].ID != low {
		t.Fatalf("ListPage offset 1 = %+v err=%v, want ID %s", page2, err, low)
	}

	// 消息与时间戳并列时：旧全量接口与分页接口都按 (created_at, id) 正序，且两类接口顺序一致。
	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "并列消息会话"})
	if err != nil {
		t.Fatalf("Create message session: %v", err)
	}
	ids := make([]string, 0, 3)
	for i := 0; i < 3; i++ {
		m, err := svc.AddMessage(ctx, dbTestUserID, sess.ID, fmt.Sprintf("并列消息%d", i))
		if err != nil {
			t.Fatalf("AddMessage %d: %v", i, err)
		}
		ids = append(ids, m.ID)
	}
	if _, err := db.Exec(`UPDATE assistant_messages SET created_at = $2 WHERE session_id = $1::uuid`,
		sess.ID, tie); err != nil {
		t.Fatalf("tie message timestamps: %v", err)
	}
	sort.Strings(ids)
	legacy, err := svc.Messages(ctx, dbTestUserID, sess.ID)
	if err != nil {
		t.Fatalf("Messages: %v", err)
	}
	for i, want := range ids {
		if legacy[i].ID != want {
			t.Fatalf("legacy message[%d] = %s, want %s", i, legacy[i].ID, want)
		}
	}
	msgPage, err := svc.MessagesPage(ctx, dbTestUserID, sess.ID, 2, "")
	if err != nil || len(msgPage.Items) != 2 || !msgPage.HasMore {
		t.Fatalf("MessagesPage = %+v err=%v", msgPage, err)
	}
	if msgPage.Items[0].ID != ids[1] || msgPage.Items[1].ID != ids[2] {
		t.Fatalf("paged message ids = %s,%s, want %s,%s",
			msgPage.Items[0].ID, msgPage.Items[1].ID, ids[1], ids[2])
	}
}

func TestDBServiceStats(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	ctx := context.Background()

	if _, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "统计"}); err != nil {
		t.Fatalf("Create: %v", err)
	}
	st, err := svc.Stats(ctx, "admin", 7)
	if err != nil {
		t.Fatalf("Stats: %v", err)
	}
	if st.WindowDays != 7 || st.Sessions < 1 || st.ActiveSessions < 1 {
		t.Fatalf("unexpected stats: %+v", st)
	}
	if _, err := svc.Stats(ctx, "member", 7); err != ErrForbidden {
		t.Fatalf("member Stats err = %v", err)
	}
}

func TestDBServiceSummarizeSetsUpto(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	svc.SetReplier(fakeReplier{})
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "摘要"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	last, err := svc.AddMessage(ctx, dbTestUserID, sess.ID, "需要总结的内容")
	if err != nil {
		t.Fatalf("AddMessage: %v", err)
	}
	got, err := svc.Summarize(ctx, dbTestUserID, sess.ID)
	if err != nil {
		t.Fatalf("Summarize: %v", err)
	}
	if got.Summary == "" || got.SummaryUpto == nil || *got.SummaryUpto != last.ID {
		t.Fatalf("summary = %q upto = %v (want %s)", got.Summary, got.SummaryUpto, last.ID)
	}
}

func TestDBExpirePendingToolCalls(t *testing.T) {
	db := openAssistantTestDB(t)
	repo := NewRepository(db)
	svc := NewService(repo)
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "过期"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	run := &Run{SessionID: sess.ID, UserID: dbTestUserID, Model: "test", PromptVersion: "test-v1"}
	if err := repo.CreateRun(ctx, run); err != nil {
		t.Fatalf("CreateRun: %v", err)
	}
	oldID := insertPendingToolCall(t, db, run.ID, 20*24*3600)
	freshID := insertPendingToolCall(t, db, run.ID, 0)

	n, err := svc.ExpirePendingToolCalls(ctx, 14*24*time.Hour)
	if err != nil {
		t.Fatalf("ExpirePendingToolCalls: %v", err)
	}
	if n != 1 {
		t.Fatalf("expired = %d, want 1", n)
	}
	oldCall, err := repo.GetToolCall(ctx, oldID, sess.ID)
	if err != nil || oldCall == nil {
		t.Fatalf("old GetToolCall = %v, %v", oldCall, err)
	}
	if oldCall.Status != "expired" {
		t.Fatalf("old status = %q, want expired", oldCall.Status)
	}
	freshCall, err := repo.GetToolCall(ctx, freshID, sess.ID)
	if err != nil || freshCall == nil {
		t.Fatalf("fresh GetToolCall = %v, %v", freshCall, err)
	}
	if freshCall.Status != "pending_approval" {
		t.Fatalf("fresh status = %q, want pending_approval", freshCall.Status)
	}

	// 超期后不能再审批：expired 不是 pending_approval。
	if _, err := svc.ApproveToolCall(ctx, dbTestUserID, "admin", sess.ID, oldID); err != ErrInvalid {
		t.Fatalf("approve expired err = %v, want ErrInvalid", err)
	}

	// 窗口内过期计数（30 天窗口包含 20 天前那条）。
	st, err := svc.Stats(ctx, "admin", 30)
	if err != nil {
		t.Fatalf("Stats: %v", err)
	}
	if st.ExpiredToolCalls != 1 {
		t.Fatalf("expired_tool_calls = %d, want 1", st.ExpiredToolCalls)
	}

	// ttl<=0 走默认 14 天：新插入一条 20 天前的 pending 会被清掉。
	anotherOld := insertPendingToolCall(t, db, run.ID, 20*24*3600)
	if n, err := svc.ExpirePendingToolCalls(ctx, 0); err != nil || n != 1 {
		t.Fatalf("default ttl expire = %d, %v", n, err)
	}
	if got, _ := repo.GetToolCall(ctx, anotherOld, sess.ID); got == nil || got.Status != "expired" {
		t.Fatalf("default ttl status = %v", got)
	}
}

// insertPendingToolCall 直接插入一条指定“已存在多少秒”的待审批记录，用于超期测试。
func insertPendingToolCall(t *testing.T, db *sql.DB, runID string, ageSeconds int) string {
	t.Helper()
	var id string
	const q = `INSERT INTO assistant_tool_calls
		  (run_id, seq, tool_name, params, status, created_at)
		VALUES ($1::uuid,
		        (SELECT COALESCE(MAX(seq), 0) + 1 FROM assistant_tool_calls WHERE run_id = $1::uuid),
		        'propose_log_entry', '{}'::jsonb, 'pending_approval', now() - ($2 || ' seconds')::interval)
		RETURNING id`
	if err := db.QueryRow(q, runID, ageSeconds).Scan(&id); err != nil {
		t.Fatalf("insert pending tool call: %v", err)
	}
	return id
}

type allowAllProjects struct{}

func (allowAllProjects) CanReadProject(context.Context, string, string) (bool, error) {
	return true, nil
}

func TestDBProposeLogNotifiesAlert(t *testing.T) {
	db := openAssistantTestDB(t)
	repo := NewRepository(db)
	svc := NewService(repo)
	svc.SetProjectAccessChecker(allowAllProjects{})
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "提议"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	run := &Run{SessionID: sess.ID, UserID: dbTestUserID, Model: "test", PromptVersion: "test-v1"}
	if err := repo.CreateRun(ctx, run); err != nil {
		t.Fatalf("CreateRun: %v", err)
	}
	var gotTitle string
	svc.SetAlertReporter(func(title, _ string) error { gotTitle = title; return nil })
	id, err := svc.ProposeLog(ctx, dbTestUserID, "11111111-1111-1111-1111-111111111111", "建议记录的日志内容", run.ID)
	if err != nil || id == "" {
		t.Fatalf("ProposeLog = %q, %v", id, err)
	}
	if gotTitle == "" {
		t.Fatal("alert reporter was not called")
	}
}

func TestDBListAllToolCalls(t *testing.T) {
	db := openAssistantTestDB(t)
	repo := NewRepository(db)
	svc := NewService(repo)
	ctx := context.Background()

	sess1, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "审计-a"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	sess2, err := svc.Create(ctx, dbTestOtherID, CreateSessionRequest{Title: "审计-b"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	run1 := &Run{SessionID: sess1.ID, UserID: dbTestUserID, Model: "test", PromptVersion: "test-v1"}
	run2 := &Run{SessionID: sess2.ID, UserID: dbTestOtherID, Model: "test", PromptVersion: "test-v1"}
	for _, run := range []*Run{run1, run2} {
		if err := repo.CreateRun(ctx, run); err != nil {
			t.Fatalf("CreateRun: %v", err)
		}
	}
	pendingID := insertPendingToolCall(t, db, run1.ID, 0)
	approvedID := insertPendingToolCall(t, db, run2.ID, 0)
	if err := repo.SetToolCallStatus(ctx, approvedID, "approved", "digest"); err != nil {
		t.Fatalf("SetToolCallStatus: %v", err)
	}

	// admin 可跨用户看到两条，session_id 已回填。
	all, err := svc.AllToolCalls(ctx, "admin", "", 7, 50)
	if err != nil {
		t.Fatalf("AllToolCalls: %v", err)
	}
	byID := map[string]ToolCall{}
	for _, tc := range all {
		byID[tc.ID] = tc
	}
	if byID[pendingID].SessionID != sess1.ID || byID[pendingID].UserID != dbTestUserID {
		t.Fatalf("pending row = %+v", byID[pendingID])
	}
	if byID[approvedID].SessionID != sess2.ID || byID[approvedID].UserID != dbTestOtherID {
		t.Fatalf("approved row = %+v", byID[approvedID])
	}

	// 状态过滤
	pendingOnly, err := svc.AllToolCalls(ctx, "admin", "pending_approval", 7, 50)
	if err != nil {
		t.Fatalf("AllToolCalls pending: %v", err)
	}
	for _, tc := range pendingOnly {
		if tc.Status != "pending_approval" {
			t.Fatalf("unexpected status %q", tc.Status)
		}
	}
	// offset 分页：limit=1 offset=0/1 依次返回两条不同记录，offset=总数 为空，负数 offset 按 0。
	total := len(all)
	p1, err := svc.AllToolCallsPage(ctx, "admin", "", 7, 1, 0)
	if err != nil || len(p1) != 1 {
		t.Fatalf("calls page1 len=%d err=%v", len(p1), err)
	}
	p2, err := svc.AllToolCallsPage(ctx, "admin", "", 7, 1, 1)
	if err != nil || len(p2) != 1 {
		t.Fatalf("calls page2 len=%d err=%v", len(p2), err)
	}
	if p1[0].ID == p2[0].ID {
		t.Fatalf("calls page1/page2 returned same row %s", p1[0].ID)
	}
	pnone, err := svc.AllToolCallsPage(ctx, "admin", "", 7, 1, total)
	if err != nil || len(pnone) != 0 {
		t.Fatalf("calls offset beyond end len=%d err=%v", len(pnone), err)
	}
	pneg, err := svc.AllToolCallsPage(ctx, "admin", "", 7, 1, -3)
	if err != nil || len(pneg) != 1 {
		t.Fatalf("calls negative offset len=%d err=%v", len(pneg), err)
	}
	// 非 admin 拒绝
	if _, err := svc.AllToolCalls(ctx, "maintainer", "", 7, 50); err != ErrForbidden {
		t.Fatalf("maintainer err = %v, want ErrForbidden", err)
	}
}

type usageStreamReplier struct{}

func (usageStreamReplier) Reply(ctx context.Context, _ []Message) (string, error) {
	if sink := usageSinkFromContext(ctx); sink != nil {
		sink.InputTokens = 11
		sink.OutputTokens = 22
	}
	return "ui", nil
}

func (usageStreamReplier) ReplyStream(ctx context.Context, _ []Message, onDelta func(string) error) (string, error) {
	if sink := usageSinkFromContext(ctx); sink != nil {
		sink.InputTokens = 11
		sink.OutputTokens = 22
	}
	if onDelta != nil {
		if err := onDelta("hi"); err != nil {
			return "", err
		}
	}
	return "hi", nil
}

func TestDBRunTokensPersisted(t *testing.T) {
	db := openAssistantTestDB(t)
	repo := NewRepository(db)
	svc := NewService(repo)
	svc.SetReplier(usageStreamReplier{})
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "tokens"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	// 流式路径
	streamed, err := svc.StartRunStream(ctx, dbTestUserID, sess.ID, "问题1", func(string) error { return nil })
	if err != nil {
		t.Fatalf("StartRunStream: %v", err)
	}
	if streamed.Run.InputTokens != 11 || streamed.Run.OutputTokens != 22 {
		t.Fatalf("streamed run tokens = %d/%d, want 11/22", streamed.Run.InputTokens, streamed.Run.OutputTokens)
	}
	// 非流式路径（Reply）
	plain, err := svc.StartRun(ctx, dbTestUserID, sess.ID, "问题2")
	if err != nil {
		t.Fatalf("StartRun: %v", err)
	}
	if plain.Run.InputTokens != 11 || plain.Run.OutputTokens != 22 {
		t.Fatalf("plain run tokens = %d/%d, want 11/22", plain.Run.InputTokens, plain.Run.OutputTokens)
	}
	// DB 落库：runs 行 + 当日 usage 累加
	var in, out int
	if err := db.QueryRow(`SELECT input_tokens, output_tokens FROM assistant_runs WHERE id=$1`, streamed.Run.ID).Scan(&in, &out); err != nil {
		t.Fatalf("query run tokens: %v", err)
	}
	if in != 11 || out != 22 {
		t.Fatalf("db run tokens = %d/%d", in, out)
	}
	usage, err := svc.Usage(ctx, dbTestUserID)
	if err != nil {
		t.Fatalf("Usage: %v", err)
	}
	if usage.InputTokens != 22 || usage.OutputTokens != 44 {
		t.Fatalf("usage tokens = %d/%d, want 22/44", usage.InputTokens, usage.OutputTokens)
	}
	stats, err := svc.Stats(ctx, "admin", 7)
	if err != nil {
		t.Fatalf("Stats: %v", err)
	}
	if stats.InputTokens < 22 || stats.OutputTokens < 44 {
		t.Fatalf("stats tokens = %d/%d", stats.InputTokens, stats.OutputTokens)
	}
}

func TestDBAutoTitleFromFirstMessage(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	ctx := context.Background()

	// 默认占位标题「新会话」：首条用户消息自动替换（折叠空白、截断 40 字）
	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if sess.Title != defaultSessionTitle {
		t.Fatalf("default title = %q, want %q", sess.Title, defaultSessionTitle)
	}
	long := "  第一行\n\n第二行  " + strings.Repeat("长", 60)
	if _, err := svc.AddMessage(ctx, dbTestUserID, sess.ID, long); err != nil {
		t.Fatalf("AddMessage: %v", err)
	}
	want := "第一行 第二行 " + strings.Repeat("长", 32) // 3+1+3+1+32 = 40 字
	got, err := svc.Get(ctx, dbTestUserID, sess.ID)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if got.Title != want || strings.Contains(got.Title, "\n") {
		t.Fatalf("auto title = %q, want %q", got.Title, want)
	}
	// 第二条用户消息不再改标题。
	if _, err := svc.AddMessage(ctx, dbTestUserID, sess.ID, "第二条消息"); err != nil {
		t.Fatalf("AddMessage2: %v", err)
	}
	got, _ = svc.Get(ctx, dbTestUserID, sess.ID)
	if got.Title != want {
		t.Fatalf("title changed after second message: %q", got.Title)
	}

	// 已有自定义标题的会话不受影响。
	custom, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "我的排查记录"})
	if err != nil {
		t.Fatalf("Create custom: %v", err)
	}
	if _, err := svc.AddMessage(ctx, dbTestUserID, custom.ID, "新消息"); err != nil {
		t.Fatalf("AddMessage custom: %v", err)
	}
	got, _ = svc.Get(ctx, dbTestUserID, custom.ID)
	if got.Title != "我的排查记录" {
		t.Fatalf("custom title overwritten: %q", got.Title)
	}

	// 历史遗留占位「新会话」的会话：下一条用户消息同样自动命名。
	legacy, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: defaultSessionTitle})
	if err != nil {
		t.Fatalf("Create legacy: %v", err)
	}
	if _, err := svc.AddMessage(ctx, dbTestUserID, legacy.ID, "旧会话的第一条消息"); err != nil {
		t.Fatalf("AddMessage legacy: %v", err)
	}
	got, _ = svc.Get(ctx, dbTestUserID, legacy.ID)
	if got.Title != "旧会话的第一条消息" {
		t.Fatalf("legacy placeholder title = %q", got.Title)
	}
}

func TestDBDailyRunLimit(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	svc.SetReplier(fakeReplier{})
	svc.SetDailyRunLimit(2)
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "配额"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	for i := 0; i < 2; i++ {
		if _, err := svc.StartRun(ctx, dbTestUserID, sess.ID, "问题"); err != nil {
			t.Fatalf("run %d: %v", i+1, err)
		}
	}
	if _, err := svc.StartRun(ctx, dbTestUserID, sess.ID, "第三次"); !errors.Is(err, ErrQuota) {
		t.Fatalf("third run err = %v, want ErrQuota", err)
	}
	usage, err := svc.Usage(ctx, dbTestUserID)
	if err != nil {
		t.Fatalf("Usage: %v", err)
	}
	if usage.RunLimit != 2 || usage.Runs != 2 {
		t.Fatalf("usage = %+v, want runs=2 limit=2", usage)
	}
	// 未设置时回退默认 100。
	fresh := NewService(NewRepository(db))
	if usage, err := fresh.Usage(ctx, dbTestOtherID); err != nil || usage.RunLimit != defaultDailyRuns {
		t.Fatalf("default limit usage = %+v, err = %v", usage, err)
	}
}

func TestDBConcurrentStartRunRespectsQuota(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	svc.SetReplier(fakeReplier{})
	svc.SetDailyRunLimit(1)
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "并发配额"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	const workers = 8
	var wg sync.WaitGroup
	results := make(chan error, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, err := svc.StartRun(ctx, dbTestUserID, sess.ID, fmt.Sprintf("并发问题 %d", i))
			results <- err
		}(i)
	}
	wg.Wait()
	close(results)
	success, quota := 0, 0
	for err := range results {
		switch {
		case err == nil:
			success++
		case errors.Is(err, ErrQuota):
			quota++
		default:
			t.Fatalf("unexpected StartRun error: %v", err)
		}
	}
	if success != 1 || quota != workers-1 {
		t.Fatalf("concurrent StartRun success=%d quota=%d, want 1/%d", success, quota, workers-1)
	}
	usage, err := svc.Usage(ctx, dbTestUserID)
	if err != nil {
		t.Fatalf("Usage: %v", err)
	}
	if usage.Runs != 1 {
		t.Fatalf("usage runs = %d, want 1", usage.Runs)
	}
}

func TestCheckDailyQuotaFailsClosedOnUsageLookupError(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	err := svc.checkDailyQuota(context.Background(), "not-a-uuid")
	if err == nil {
		t.Fatal("checkDailyQuota err = nil, want usage lookup error")
	}
	if errors.Is(err, ErrQuota) {
		t.Fatalf("checkDailyQuota err = ErrQuota, want underlying lookup error: %v", err)
	}
}

func TestDBToolCallUsageCounter(t *testing.T) {
	db := openAssistantTestDB(t)
	repo := NewRepository(db)
	svc := NewService(repo)
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "计数"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	run := &Run{SessionID: sess.ID, UserID: dbTestUserID, Model: "test", PromptVersion: "test-v1"}
	if err := repo.CreateRun(ctx, run); err != nil {
		t.Fatalf("CreateRun: %v", err)
	}
	if err := repo.RecordToolCall(ctx, run.ID, "list_my_todos", []byte(`{"date":""}`), []byte(`[]`),
		"success", 3, "req-1"); err != nil {
		t.Fatalf("RecordToolCall: %v", err)
	}
	if _, err := repo.InsertPendingToolCall(ctx, run.ID, "propose_log_entry", `{"content":"x"}`); err != nil {
		t.Fatalf("InsertPendingToolCall: %v", err)
	}
	usage, err := svc.Usage(ctx, dbTestUserID)
	if err != nil {
		t.Fatalf("Usage: %v", err)
	}
	if usage.ToolCalls != 2 {
		t.Fatalf("tool_calls = %d, want 2", usage.ToolCalls)
	}
}

type blockingReplier struct{ started chan struct{} }

func (blockingReplier) Reply(context.Context, []Message) (string, error) { return "x", nil }

func (b blockingReplier) ReplyStream(ctx context.Context, _ []Message, onDelta func(string) error) (string, error) {
	if err := onDelta("部分回答"); err != nil {
		return "", err
	}
	// 模拟 provider 已回传中途 usage 快照：取消后应把已消耗 token 记到 cancelled run。
	if sink := usageSinkFromContext(ctx); sink != nil {
		sink.InputTokens = 13
		sink.OutputTokens = 7
	}
	if b.started != nil {
		close(b.started)
	}
	<-ctx.Done()
	return "", ctx.Err()
}

func TestDBCancelRun(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	started := make(chan struct{})
	svc.SetReplier(blockingReplier{started: started})
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "取消"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	type outcome struct {
		r   *RunResult
		err error
	}
	done := make(chan outcome, 1)
	runIDs := make(chan string, 1)
	go func() {
		r, err := svc.StartRunStreamWithRun(ctx, dbTestUserID, sess.ID, "问题", func(id string) { runIDs <- id },
			func(string) error { return nil })
		done <- outcome{r: r, err: err}
	}()
	runID := <-runIDs
	<-started

	// 其他用户读不到私有会话 → 不能取消别人的 run。
	if err := svc.CancelRun(ctx, dbTestOtherID, "member", sess.ID, runID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user cancel err = %v, want ErrNotFound", err)
	}
	// 发起人取消成功。
	if err := svc.CancelRun(ctx, dbTestUserID, "member", sess.ID, runID); err != nil {
		t.Fatalf("owner cancel: %v", err)
	}
	out := <-done
	if !errors.Is(out.err, ErrCancelled) || out.r == nil || out.r.Run.Status != "cancelled" {
		t.Fatalf("outcome = r=%+v err=%v", out.r, out.err)
	}
	if len(out.r.Messages) != 2 || out.r.Messages[1].Content != "部分回答" {
		t.Fatalf("messages = %+v", out.r.Messages)
	}
	msgs, err := svc.Messages(ctx, dbTestUserID, sess.ID)
	if err != nil || len(msgs) != 2 || msgs[1].Content != "部分回答" {
		t.Fatalf("persisted messages = %v, %v", msgs, err)
	}
	// 中途 usage 快照：取消后 run 与返回结果都应保留已消耗 token（不再恒为 0）。
	if out.r.Run.InputTokens != 13 || out.r.Run.OutputTokens != 7 {
		t.Fatalf("cancelled run tokens = %d/%d, want 13/7", out.r.Run.InputTokens, out.r.Run.OutputTokens)
	}
	var dbIn, dbOut int
	var dbModel, dbPromptVersion string
	if err := db.QueryRow(`SELECT input_tokens, output_tokens, model, prompt_version FROM assistant_runs WHERE id = $1::uuid`, runID).
		Scan(&dbIn, &dbOut, &dbModel, &dbPromptVersion); err != nil {
		t.Fatalf("query cancelled run tokens: %v", err)
	}
	if dbIn != 13 || dbOut != 7 {
		t.Fatalf("persisted cancelled run tokens = %d/%d, want 13/7", dbIn, dbOut)
	}
	if dbModel != "py-agent" || dbPromptVersion != "assistant-chat-v1" {
		t.Fatalf("persisted cancelled run metadata = %s/%s, want py-agent/assistant-chat-v1", dbModel, dbPromptVersion)
	}
	// 已结束的 run 再次取消 → ErrInvalid。
	if err := svc.CancelRun(ctx, dbTestUserID, "member", sess.ID, runID); !errors.Is(err, ErrInvalid) {
		t.Fatalf("second cancel err = %v, want ErrInvalid", err)
	}
}

func TestDBShareLifecycle(t *testing.T) {
	db := openAssistantTestDB(t)
	repo := NewRepository(db)
	svc := NewService(repo)
	svc.SetReplier(fakeReplier{})
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "分享会话"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if _, err := svc.AddMessage(ctx, dbTestUserID, sess.ID, "问题"); err != nil {
		t.Fatalf("AddMessage: %v", err)
	}
	run := &Run{SessionID: sess.ID, UserID: dbTestUserID, Model: "test", PromptVersion: "test-v1"}
	if err := repo.CreateRun(ctx, run); err != nil {
		t.Fatalf("CreateRun: %v", err)
	}
	if _, err := repo.AddAssistantMessage(ctx, sess.ID, run.ID, "回答", nil); err != nil {
		t.Fatalf("AddAssistantMessage: %v", err)
	}

	created, err := svc.CreateShare(ctx, dbTestUserID, sess.ID, 1)
	if err != nil || created == nil || len(created.Token) < 40 {
		t.Fatalf("CreateShare: %+v, %v", created, err)
	}
	// 库里只存 SHA-256 哈希，不存 token 明文。
	var stored string
	if err := db.QueryRowContext(ctx, `SELECT token_hash FROM assistant_shares WHERE id = $1::uuid`, created.ID).Scan(&stored); err != nil {
		t.Fatalf("query token_hash: %v", err)
	}
	if stored == created.Token || len(stored) != 64 {
		t.Fatalf("token_hash stored = %q", stored)
	}

	shares, err := svc.ListShares(ctx, dbTestUserID, sess.ID)
	if err != nil || len(shares) != 1 || shares[0].ID != created.ID {
		t.Fatalf("ListShares = %+v, %v", shares, err)
	}
	// 公开快照无需身份，只含 user/assistant 消息。
	pub, err := svc.GetPublicShare(ctx, created.Token)
	if err != nil {
		t.Fatalf("GetPublicShare: %v", err)
	}
	if pub.Title != "分享会话" || len(pub.Messages) != 2 || pub.Messages[1].Role != "assistant" {
		t.Fatalf("public share = %+v", pub)
	}

	if _, err := svc.CreateShare(ctx, dbTestUserID, sess.ID, 91); !errors.Is(err, ErrInvalid) {
		t.Fatalf("ttl 91 err = %v, want ErrInvalid", err)
	}
	// 读不到私有会话的其他用户不能撤销。
	if err := svc.RevokeShare(ctx, dbTestOtherID, "member", sess.ID, created.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user revoke err = %v, want ErrNotFound", err)
	}
	if err := svc.RevokeShare(ctx, dbTestUserID, "member", sess.ID, created.ID); err != nil {
		t.Fatalf("owner revoke: %v", err)
	}
	if _, err := svc.GetPublicShare(ctx, created.Token); !errors.Is(err, ErrNotFound) {
		t.Fatalf("revoked share err = %v, want ErrNotFound", err)
	}

	// 过期链接：把 expires_at 改到过去 → 404。
	expired, err := svc.CreateShare(ctx, dbTestUserID, sess.ID, 1)
	if err != nil {
		t.Fatalf("CreateShare expired: %v", err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE assistant_shares SET expires_at = now() - interval '1 hour' WHERE id = $1::uuid`, expired.ID); err != nil {
		t.Fatalf("expire share: %v", err)
	}
	if _, err := svc.GetPublicShare(ctx, expired.Token); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expired share err = %v, want ErrNotFound", err)
	}
	if _, err := svc.GetPublicShare(ctx, "not-a-real-token-0123456789"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("invalid token err = %v, want ErrNotFound", err)
	}
}

type denyAllProjects struct{}

func (denyAllProjects) CanReadProject(context.Context, string, string) (bool, error) {
	return false, nil
}

func TestDBListPaginationFiltersProjectVisibility(t *testing.T) {
	db := openAssistantTestDB(t)
	repo := NewRepository(db)
	ctx := context.Background()
	const projectID = "00000000-0000-0000-0000-00000000a5f1"
	if _, err := db.Exec(
		`INSERT INTO projects (id, code, name, owner_user_id, created_by)
		 VALUES ($1::uuid, $2, $3, $4::uuid, $4::uuid)`,
		projectID, "dbtest-assistant-page", "Assistant DB Test Project", dbTestUserID); err != nil {
		t.Fatalf("insert project: %v", err)
	}
	t.Cleanup(func() {
		_, _ = db.Exec(`DELETE FROM assistant_sessions WHERE project_id = $1::uuid`, projectID)
		_, _ = db.Exec(`DELETE FROM projects WHERE id = $1::uuid`, projectID)
	})
	svc := NewService(repo)
	svc.SetProjectAccessChecker(denyAllProjects{})

	// 交错创建：own1, proj1, own2, proj2, own3（项目会话属于其他用户且当前用户无权读取）。
	ownTitles := []string{"own1", "own2", "own3"}
	projTitles := []string{"proj1", "proj2"}
	for i, title := range ownTitles {
		if _, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: title}); err != nil {
			t.Fatalf("Create %s: %v", title, err)
		}
		if i < 2 {
			p := projectID
			ps := &Session{UserID: dbTestOtherID, ProjectID: &p, Title: projTitles[i]}
			if err := repo.CreateSession(ctx, ps); err != nil {
				t.Fatalf("CreateSession %s: %v", projTitles[i], err)
			}
		}
	}

	// 可见会话只有 3 条 own：page1 必须是 2 条（不能被不可见项目会话占掉名额），page2 1 条。
	page1, err := svc.ListPage(ctx, dbTestUserID, statusActive, "", 2, 0)
	if err != nil || len(page1) != 2 {
		t.Fatalf("page1 len=%d err=%v", len(page1), err)
	}
	page2, err := svc.ListPage(ctx, dbTestUserID, statusActive, "", 2, 2)
	if err != nil || len(page2) != 1 {
		t.Fatalf("page2 len=%d err=%v", len(page2), err)
	}
	seen := map[string]bool{}
	for _, s := range append(page1, page2...) {
		seen[s.Title] = true
	}
	for _, title := range ownTitles {
		if !seen[title] {
			t.Fatalf("own session %q missing from pages: %v", title, seen)
		}
	}
	for _, title := range projTitles {
		if seen[title] {
			t.Fatalf("unreadable project session %q leaked into pages", title)
		}
	}
	none, err := svc.ListPage(ctx, dbTestUserID, statusActive, "", 2, 3)
	if err != nil || len(none) != 0 {
		t.Fatalf("offset beyond visible len=%d err=%v", len(none), err)
	}
}

func TestDBListSessionsPagination(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	ctx := context.Background()
	var ids []string
	for _, title := range []string{"分页一", "分页二", "分页三"} {
		sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: title})
		if err != nil {
			t.Fatalf("Create %s: %v", title, err)
		}
		ids = append(ids, sess.ID)
	}
	page1, err := svc.ListPage(ctx, dbTestUserID, statusActive, "", 2, 0)
	if err != nil || len(page1) != 2 {
		t.Fatalf("page1 len=%d err=%v", len(page1), err)
	}
	page2, err := svc.ListPage(ctx, dbTestUserID, statusActive, "", 2, 2)
	if err != nil || len(page2) != 1 {
		t.Fatalf("page2 len=%d err=%v", len(page2), err)
	}
	seen := map[string]bool{}
	for _, s := range append(page1, page2...) {
		seen[s.ID] = true
	}
	for _, id := range ids {
		if !seen[id] {
			t.Fatalf("session %s missing from paginated pages", id)
		}
	}
	none, err := svc.ListPage(ctx, dbTestUserID, statusActive, "", 2, 99)
	if err != nil || len(none) != 0 {
		t.Fatalf("offset beyond end len=%d err=%v", len(none), err)
	}
	// 负数 offset 按 0 处理；List 兼容旧行为（offset 0）。
	first, err := svc.ListPage(ctx, dbTestUserID, statusActive, "", 2, -5)
	if err != nil || len(first) != 2 {
		t.Fatalf("negative offset len=%d err=%v", len(first), err)
	}
	all, err := svc.List(ctx, dbTestUserID, statusActive, "", 50)
	if err != nil || len(all) != 3 {
		t.Fatalf("List len=%d err=%v", len(all), err)
	}
}

func TestDBExportMetadataAndAttachments(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	svc.SetReplier(fakeReplier{})
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "导出验收"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if _, err := svc.StartRun(ctx, dbTestUserID, sess.ID, "导出问题"); err != nil {
		t.Fatalf("StartRun: %v", err)
	}
	if _, err := svc.CreateAttachment(ctx, dbTestUserID, sess.ID, CreateAttachmentRequest{
		Filename: "notes.txt", Content: "SECRET_EXPORT_BODY_XYZ"}); err != nil {
		t.Fatalf("CreateAttachment: %v", err)
	}
	md, err := svc.Export(ctx, dbTestUserID, sess.ID)
	if err != nil {
		t.Fatalf("Export: %v", err)
	}
	for _, want := range []string{
		"# 导出验收",
		"- 会话 ID：`" + sess.ID + "`",
		"- 状态：active",
		"- 附件（仅文件名，不含正文）：notes.txt",
		"## 用户",
		"导出问题",
		"## 助手",
		"fake answer",
	} {
		if !strings.Contains(md, want) {
			t.Fatalf("export markdown missing %q:\n%s", want, md)
		}
	}
	if strings.Contains(md, "SECRET_EXPORT_BODY_XYZ") {
		t.Fatalf("export markdown leaked attachment content:\n%s", md)
	}
}

func TestDBAdminSessionDetail(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	svc.SetReplier(fakeReplier{})
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "他人会话"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if _, err := svc.AddMessage(ctx, dbTestUserID, sess.ID, "问题"); err != nil {
		t.Fatalf("AddMessage: %v", err)
	}
	if _, err := svc.CreateAttachment(ctx, dbTestUserID, sess.ID, CreateAttachmentRequest{
		Filename: "notes.txt", Content: "机密附件正文"}); err != nil {
		t.Fatalf("CreateAttachment: %v", err)
	}
	detail, err := svc.AdminSessionDetail(ctx, sess.ID)
	if err != nil || detail == nil {
		t.Fatalf("AdminSessionDetail = %+v, %v", detail, err)
	}
	if detail.Session.ID != sess.ID || detail.Session.UserID != dbTestUserID || detail.Session.Title != "他人会话" {
		t.Fatalf("session = %+v", detail.Session)
	}
	if len(detail.Messages) != 1 || detail.Messages[0].Content != "问题" {
		t.Fatalf("messages = %+v", detail.Messages)
	}
	if len(detail.Attachments) != 1 || detail.Attachments[0].Filename != "notes.txt" || detail.Attachments[0].Content != "" {
		t.Fatalf("attachments = %+v (content must be cleared)", detail.Attachments)
	}
	if _, err := svc.AdminSessionDetail(ctx, "00000000-0000-0000-0000-000000000000"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing session err = %v, want ErrNotFound", err)
	}
}

func TestDBRoleDailyRunLimits(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	svc.SetReplier(fakeReplier{})
	svc.SetDailyRunLimit(100)
	svc.SetRoleDailyRunLimit(auth.RoleAdmin, 2)
	svc.SetRoleDailyRunLimit(auth.RoleMaintainer, 3)
	ctx := context.Background()
	adminCtx := WithUserRole(ctx, auth.RoleAdmin)
	memberCtx := WithUserRole(ctx, auth.RoleMember)

	sess, err := svc.Create(adminCtx, dbTestUserID, CreateSessionRequest{Title: "角色配额"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	// admin 配额 2：前两次成功，第三次（上下文带 admin 角色）→ ErrQuota。
	for i := 0; i < 2; i++ {
		if _, err := svc.StartRun(adminCtx, dbTestUserID, sess.ID, "问题"); err != nil {
			t.Fatalf("admin run %d: %v", i+1, err)
		}
	}
	if _, err := svc.StartRun(adminCtx, dbTestUserID, sess.ID, "问题"); !errors.Is(err, ErrQuota) {
		t.Fatalf("admin 3rd run err = %v, want ErrQuota", err)
	}
	// 同一用户以 member 角色（配额 100）仍可继续；未设置角色上下文也按 member。
	if _, err := svc.StartRun(memberCtx, dbTestUserID, sess.ID, "问题"); err != nil {
		t.Fatalf("member role run: %v", err)
	}
	if _, err := svc.StartRun(ctx, dbTestUserID, sess.ID, "问题"); err != nil {
		t.Fatalf("default-role run: %v", err)
	}
	usage, err := svc.Usage(adminCtx, dbTestUserID)
	if err != nil || usage.RunLimit != 2 || usage.Runs != 4 {
		t.Fatalf("admin usage = %+v, err=%v", usage, err)
	}
	usage, err = svc.Usage(memberCtx, dbTestUserID)
	if err != nil || usage.RunLimit != 100 {
		t.Fatalf("member usage = %+v, err=%v", usage, err)
	}
	// 未配置的角色回退基础配额；配置了的 maintainer 生效。
	if got := svc.runLimitFor(auth.RoleMaintainer); got != 3 {
		t.Fatalf("maintainer runLimitFor = %d, want 3", got)
	}
	if got := svc.runLimitFor(auth.RoleViewer); got != 100 {
		t.Fatalf("viewer runLimitFor = %d, want fallback 100", got)
	}
	// 非正数不覆盖，仍回退基础配额。
	svc.SetRoleDailyRunLimit(auth.RoleMember, 0)
	if got := svc.runLimitFor(auth.RoleMember); got != 100 {
		t.Fatalf("member limit after 0 override = %d, want 100", got)
	}
}

type captureReplier struct{ last []Message }

func (c *captureReplier) Reply(_ context.Context, msgs []Message) (string, error) {
	c.last = append([]Message(nil), msgs...)
	return "ok", nil
}

func TestDBAttachmentLifecycleAndContext(t *testing.T) {
	db := openAssistantTestDB(t)
	repo := NewRepository(db)
	svc := NewService(repo)
	rep := &captureReplier{}
	svc.SetReplier(rep)
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "附件"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if _, err := svc.CreateAttachment(ctx, dbTestUserID, sess.ID, CreateAttachmentRequest{Filename: "a.exe", Content: "x"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("bad ext err = %v, want ErrInvalid", err)
	}
	if _, err := svc.CreateAttachment(ctx, dbTestUserID, sess.ID, CreateAttachmentRequest{
		Filename: "big.txt", Content: strings.Repeat("x", maxAttachmentBytes+1)}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("too large err = %v, want ErrInvalid", err)
	}
	att, err := svc.CreateAttachment(ctx, dbTestUserID, sess.ID, CreateAttachmentRequest{
		Filename: "notes.txt", Content: "附件里的关键数值是 4.2 K。"})
	if err != nil || att.ID == "" || att.Filename != "notes.txt" || att.SizeBytes == 0 {
		t.Fatalf("CreateAttachment = %+v, %v", att, err)
	}

	// List 不回显正文。
	list, err := svc.ListAttachments(ctx, dbTestUserID, sess.ID)
	if err != nil || len(list) != 1 || list[0].Content != "" {
		t.Fatalf("ListAttachments = %+v, %v", list, err)
	}

	// run 的模型上下文包含附件声明与正文；附件内容不落库为消息。
	if _, err := svc.StartRun(ctx, dbTestUserID, sess.ID, "请总结"); err != nil {
		t.Fatalf("StartRun: %v", err)
	}
	if len(rep.last) == 0 {
		t.Fatal("replier not called")
	}
	first := rep.last[0]
	if first.Role != "user" || !strings.Contains(first.Content, "会话参考资料") || !strings.Contains(first.Content, "4.2 K") {
		t.Fatalf("attachment context = %q", first.Content)
	}
	msgs, err := svc.Messages(ctx, dbTestUserID, sess.ID)
	if err != nil {
		t.Fatalf("Messages: %v", err)
	}
	for _, m := range msgs {
		if strings.Contains(m.Content, "4.2 K") {
			t.Fatalf("attachment leaked into persisted messages: %+v", m)
		}
	}

	// 其他用户读不到私有会话 → 删除附件 404；所有者可删。
	if err := svc.DeleteAttachment(ctx, dbTestOtherID, "member", sess.ID, att.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other delete err = %v, want ErrNotFound", err)
	}
	if err := svc.DeleteAttachment(ctx, dbTestUserID, "member", sess.ID, att.ID); err != nil {
		t.Fatalf("owner delete: %v", err)
	}
	if list, _ := svc.ListAttachments(ctx, dbTestUserID, sess.ID); len(list) != 0 {
		t.Fatalf("after delete attachments = %+v", list)
	}

	// 数量上限 5。
	for i := 0; i < maxAttachmentsPerSession; i++ {
		if _, err := svc.CreateAttachment(ctx, dbTestUserID, sess.ID, CreateAttachmentRequest{Filename: "n.txt", Content: "x"}); err != nil {
			t.Fatalf("attach %d: %v", i+1, err)
		}
	}
	if _, err := svc.CreateAttachment(ctx, dbTestUserID, sess.ID, CreateAttachmentRequest{Filename: "n.txt", Content: "x"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("6th attachment err = %v, want ErrInvalid", err)
	}

	// 归档会话不可再上传。
	archived := "archived"
	if _, err := svc.Update(ctx, dbTestUserID, sess.ID, UpdateSessionRequest{Status: &archived}); err != nil {
		t.Fatalf("archive: %v", err)
	}
	if _, err := svc.CreateAttachment(ctx, dbTestUserID, sess.ID, CreateAttachmentRequest{Filename: "n.txt", Content: "x"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("archived upload err = %v, want ErrInvalid", err)
	}
}

type countingReplier struct{ calls int }

func (c *countingReplier) Reply(context.Context, []Message) (string, error) {
	c.calls++
	return "auto summary", nil
}

func TestDBAutoSummarize(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	rep := &countingReplier{}
	svc.SetReplier(rep)
	svc.SetAutoSummary(true, 3)
	ctx := context.Background()

	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "自动摘要"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	for i := 0; i < 3; i++ {
		if _, err := svc.AddMessage(ctx, dbTestUserID, sess.ID, "消息"); err != nil {
			t.Fatalf("AddMessage: %v", err)
		}
	}
	updated, err := svc.AutoSummarizeIfNeeded(ctx, sess.ID)
	if err != nil || !updated {
		t.Fatalf("first auto summary: updated=%v err=%v", updated, err)
	}
	got, err := svc.Get(ctx, dbTestUserID, sess.ID)
	if err != nil || got.Summary != "auto summary" || got.SummaryUpto == nil {
		t.Fatalf("summary = %+v, err=%v", got, err)
	}
	if rep.calls != 1 {
		t.Fatalf("calls = %d, want 1", rep.calls)
	}
	// 没有新消息：不再触发。
	if updated, err := svc.AutoSummarizeIfNeeded(ctx, sess.ID); updated || err != nil || rep.calls != 1 {
		t.Fatalf("no new messages: updated=%v err=%v calls=%d", updated, err, rep.calls)
	}
	// 又有 3 条新消息：触发第二次。
	for i := 0; i < 3; i++ {
		if _, err := svc.AddMessage(ctx, dbTestUserID, sess.ID, "新消息"); err != nil {
			t.Fatalf("AddMessage: %v", err)
		}
	}
	if updated, err := svc.AutoSummarizeIfNeeded(ctx, sess.ID); !updated || err != nil || rep.calls != 2 {
		t.Fatalf("second auto summary: updated=%v err=%v calls=%d", updated, err, rep.calls)
	}
	// 关闭后不再调用 LLM。
	svc.SetAutoSummary(false, 3)
	if updated, err := svc.AutoSummarizeIfNeeded(ctx, sess.ID); updated || err != nil || rep.calls != 2 {
		t.Fatalf("disabled: updated=%v err=%v calls=%d", updated, err, rep.calls)
	}
}

type fakeStreamReplier struct{}

func (fakeStreamReplier) Reply(context.Context, []Message) (string, error) {
	return "streamed answer", nil
}

func (fakeStreamReplier) ReplyStream(_ context.Context, _ []Message, onDelta func(string) error) (string, error) {
	if err := onDelta("streamed "); err != nil {
		return "", err
	}
	if err := onDelta("answer"); err != nil {
		return "", err
	}
	return "streamed answer", nil
}

func TestDBServiceStartRunStreamPersists(t *testing.T) {
	db := openAssistantTestDB(t)
	svc := NewService(NewRepository(db))
	svc.SetReplier(fakeStreamReplier{})
	ctx := context.Background()
	sess, err := svc.Create(ctx, dbTestUserID, CreateSessionRequest{Title: "流式"})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	var deltas []string
	result, err := svc.StartRunStream(ctx, dbTestUserID, sess.ID, "问题", func(delta string) error {
		deltas = append(deltas, delta)
		return nil
	})
	if err != nil {
		t.Fatalf("StartRunStream: %v", err)
	}
	if len(deltas) != 2 || deltas[0] != "streamed " || deltas[1] != "answer" {
		t.Fatalf("deltas = %#v", deltas)
	}
	if result.Run.Status != "done" || len(result.Messages) != 2 {
		t.Fatalf("unexpected result: %+v", result)
	}
	if result.Messages[1].Content != "streamed answer" {
		t.Fatalf("assistant content = %q", result.Messages[1].Content)
	}
	msgs, err := svc.Messages(ctx, dbTestUserID, sess.ID)
	if err != nil || len(msgs) != 2 || msgs[1].Content != "streamed answer" {
		t.Fatalf("persisted messages = %v, %v", msgs, err)
	}
}
