package assistant

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/zhu571/hiaf-lab-system/go-server/middleware"
)

type fakeService struct {
	listErr         error
	createErr       error
	startErr        error
	cancelled       bool
	lastUser        string
	lastQuery       string
	lastStatus      string
	lastLimit       int
	lastOffset      int
	lastCallsLimit  int
	lastCallsOffset int
	// 消息分页入参/返回值捕获
	lastMessagesLimit  int
	lastMessagesBefore string
	messagesPage       MessagePage
	// 工具调用审计捕获
	recordedRunID  string
	recordedTool   string
	recordedStatus string
	recordedCount  int
}

func (f *fakeService) Create(_ context.Context, userID string, _ CreateSessionRequest) (*Session, error) {
	f.lastUser = userID
	if f.createErr != nil {
		return nil, f.createErr
	}
	return &Session{ID: "s1", UserID: userID, Title: "t"}, nil
}

func (f *fakeService) List(_ context.Context, userID, status, query string, _ int) ([]Session, error) {
	f.lastUser, f.lastStatus, f.lastQuery = userID, status, query
	if f.listErr != nil {
		return nil, f.listErr
	}
	return []Session{{ID: "s1", UserID: userID, Title: "t"}}, nil
}

func (f *fakeService) ListPage(ctx context.Context, userID, status, query string, limit, offset int) ([]Session, error) {
	f.lastLimit = limit
	f.lastOffset = offset
	return f.List(ctx, userID, status, query, limit)
}

func (f *fakeService) Get(_ context.Context, userID, id string) (*Session, error) {
	return &Session{ID: id, UserID: userID}, nil
}

func (f *fakeService) Update(_ context.Context, userID, id string, _ UpdateSessionRequest) (*Session, error) {
	return &Session{ID: id, UserID: userID}, nil
}

func (f *fakeService) Archive(_ context.Context, _, _ string) error { return nil }
func (f *fakeService) Messages(_ context.Context, _, _ string) ([]Message, error) {
	return nil, nil
}
func (f *fakeService) MessagesPage(_ context.Context, _, _ string, limit int, beforeID string) (MessagePage, error) {
	f.lastMessagesLimit = limit
	f.lastMessagesBefore = beforeID
	return f.messagesPage, nil
}
func (f *fakeService) AddMessage(_ context.Context, _, _, content string) (*Message, error) {
	return &Message{ID: "m1", Role: "user", Content: content}, nil
}
func (f *fakeService) StartRun(_ context.Context, userID, sessionID, _ string) (*RunResult, error) {
	f.lastUser = userID
	if f.startErr != nil {
		return nil, f.startErr
	}
	return &RunResult{Run: Run{ID: "r1", SessionID: sessionID, UserID: userID, Status: "done"}}, nil
}
func (f *fakeService) StartRunStream(ctx context.Context, userID, sessionID, content string, onDelta func(string) error) (*RunResult, error) {
	if f.startErr != nil {
		return nil, f.startErr
	}
	if err := onDelta("hello"); err != nil {
		return nil, err
	}
	return f.StartRun(ctx, userID, sessionID, content)
}

func (f *fakeService) StartRunStreamWithRun(ctx context.Context, userID, sessionID, content string, onRun func(string), onDelta func(string) error) (*RunResult, error) {
	if f.cancelled {
		if onRun != nil {
			onRun("r1")
		}
		return &RunResult{Run: Run{ID: "r1", SessionID: sessionID, UserID: userID, Status: "cancelled"}}, ErrCancelled
	}
	if onRun != nil {
		onRun("r1")
	}
	return f.StartRunStream(ctx, userID, sessionID, content, onDelta)
}

func (f *fakeService) CancelRun(_ context.Context, userID, role, sessionID, runID string) error {
	f.lastUser = userID
	f.lastStatus = role
	return nil
}

func (f *fakeService) CreateShare(_ context.Context, userID, sessionID string, _ int) (*ShareCreated, error) {
	return &ShareCreated{Share: Share{ID: "share_1", SessionID: sessionID, CreatedBy: userID}, Token: "tok"}, nil
}

func (f *fakeService) ListShares(_ context.Context, _, _ string) ([]Share, error) {
	return []Share{}, nil
}

func (f *fakeService) RevokeShare(_ context.Context, _, _, _, _ string) error { return nil }

func (f *fakeService) GetPublicShare(_ context.Context, token string) (*SharedSession, error) {
	if token == "bad" {
		return nil, ErrNotFound
	}
	return &SharedSession{Title: "分享会话", Summary: "摘要", Messages: []SharedMessage{{Role: "user", Content: "问题"}}}, nil
}

func (f *fakeService) CreateAttachment(_ context.Context, userID, sessionID string, req CreateAttachmentRequest) (*Attachment, error) {
	return &Attachment{ID: "att_1", SessionID: sessionID, UserID: userID, Filename: req.Filename, SizeBytes: len(req.Content)}, nil
}

func (f *fakeService) ListAttachments(_ context.Context, _, _ string) ([]Attachment, error) {
	return []Attachment{}, nil
}

func (f *fakeService) DeleteAttachment(_ context.Context, _, _, _, _ string) error { return nil }

func (f *fakeService) AdminSessionDetail(_ context.Context, sessionID string) (*AdminSessionDetail, error) {
	if sessionID == "missing" {
		return nil, ErrNotFound
	}
	return &AdminSessionDetail{
		Session:     Session{ID: sessionID, UserID: "user_other", Title: "他人会话", Status: "active"},
		Messages:    []Message{{ID: "m1", SessionID: sessionID, Role: "assistant", Content: "他人的回答"}},
		Attachments: []Attachment{},
	}, nil
}

func (f *fakeService) Usage(_ context.Context, userID string) (Usage, error) {
	return Usage{Date: "2026-11-26", Runs: 1, RunLimit: 100}, nil
}

func (f *fakeService) Export(_ context.Context, _, id string) (string, error) {
	return "# exported " + id, nil
}

func (f *fakeService) Summarize(_ context.Context, _, id string) (*Session, error) {
	return &Session{ID: id, Title: "t", Summary: "summary"}, nil
}

func (f *fakeService) SearchForTool(_ context.Context, _, query string, _ int) ([]Session, error) {
	return []Session{{ID: "s1", Title: query, Status: "active"}}, nil
}

func (f *fakeService) SearchProject(_ context.Context, _, _, query string, _ int) ([]ToolRecord, error) {
	return []ToolRecord{{Kind: "log", ID: "l1", Title: query}}, nil
}

func (f *fakeService) RecordToolCall(_ context.Context, runID, toolName string, _ []byte, _ []byte, status string, _ int, _ string) error {
	f.recordedRunID = runID
	f.recordedTool = toolName
	f.recordedStatus = status
	f.recordedCount++
	return nil
}

func (f *fakeService) ProposeLog(context.Context, string, string, string, string) (string, error) {
	return "tc1", nil
}

func (f *fakeService) ToolCalls(context.Context, string, string) ([]ToolCall, error) {
	return []ToolCall{{ID: "tc1", Status: "pending_approval", ToolName: "propose_log_entry"}}, nil
}

func (f *fakeService) ApproveToolCall(context.Context, string, string, string, string) (*ToolCall, error) {
	return &ToolCall{ID: "tc1", Status: "approved"}, nil
}

func (f *fakeService) RejectToolCall(context.Context, string, string, string, string) error {
	return nil
}

func (f *fakeService) Stats(_ context.Context, role string, days int) (Stats, error) {
	if role != "admin" {
		return Stats{}, ErrForbidden
	}
	if days <= 0 {
		days = 7
	}
	return Stats{WindowDays: days, Sessions: 3, Runs: 5, PendingToolCalls: 1}, nil
}

func (f *fakeService) ListMyTodos(_ context.Context, userID, date string, _ int) ([]ToolRecord, error) {
	return []ToolRecord{{Kind: "todo", ID: "td1", Title: "检查真空泵", Status: "pending"}}, nil
}

func (f *fakeService) AllToolCalls(_ context.Context, role, status string, days, limit int) ([]ToolCall, error) {
	if role != "admin" {
		return nil, ErrForbidden
	}
	if status != "" && status != "pending_approval" && status != "approved" {
		return nil, ErrInvalid
	}
	return []ToolCall{{ID: "tc1", ToolName: "propose_log_entry", Status: "approved", SessionID: "s1"}}, nil
}

func (f *fakeService) AllToolCallsPage(ctx context.Context, role, status string, days, limit, offset int) ([]ToolCall, error) {
	f.lastCallsLimit = limit
	f.lastCallsOffset = offset
	return f.AllToolCalls(ctx, role, status, days, limit)
}

func authedRequest(method, target string, body string) *http.Request {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	claims := &middleware.UserClaims{UserID: "u1", Username: "tester"}
	return req.WithContext(middleware.WithUserClaims(req.Context(), claims))
}

func withParam(req *http.Request, key, value string) *http.Request {
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add(key, value)
	return req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
}

func TestHandlerListPassesUserAndFilters(t *testing.T) {
	svc := &fakeService{}
	h := NewHandler(svc)
	req := authedRequest(http.MethodGet, "/assistant/sessions?status=archived&q=rf&limit=20&offset=40", "")
	w := httptest.NewRecorder()
	h.List(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d", w.Code)
	}
	if svc.lastUser != "u1" || svc.lastStatus != "archived" || svc.lastQuery != "rf" {
		t.Fatalf("unexpected args: %+v", svc)
	}
	if svc.lastLimit != 20 || svc.lastOffset != 40 {
		t.Fatalf("unexpected paging args: limit=%d offset=%d", svc.lastLimit, svc.lastOffset)
	}
}

func TestHandlerCreateMapsProjectUnsupported(t *testing.T) {
	h := NewHandler(&fakeService{createErr: ErrProjectUnsupported})
	req := authedRequest(http.MethodPost, "/assistant/sessions", `{"project_id":"p1"}`)
	w := httptest.NewRecorder()
	h.Create(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status = %d", w.Code)
	}
}

func TestHandlerStartRunMapsUpstream(t *testing.T) {
	h := NewHandler(&fakeService{startErr: ErrUpstream})
	req := withParam(authedRequest(http.MethodPost, "/assistant/sessions/s1/runs", `{"content":"hi"}`), "id", "s1")
	w := httptest.NewRecorder()
	h.StartRun(w, req)
	if w.Code != http.StatusBadGateway {
		t.Fatalf("status = %d", w.Code)
	}
}

func TestHandlerSearchSessionsToolRequiresService(t *testing.T) {
	h := NewHandler(&fakeService{})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/tools/search-sessions", strings.NewReader(`{}`))
	w := httptest.NewRecorder()
	h.SearchSessionsTool(w, req)
	if w.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", w.Code)
	}
}

func TestHandlerAdminToolCalls(t *testing.T) {
	svc := &fakeService{}
	h := NewHandler(svc)
	req := authedRequest(http.MethodGet, "/api/v1/admin/assistant/tool-calls?days=30&status=approved&limit=10&offset=20", "")
	middleware.GetUserClaims(req.Context()).Role = "admin"
	w := httptest.NewRecorder()
	h.AdminToolCalls(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d", w.Code)
	}
	if svc.lastCallsLimit != 10 || svc.lastCallsOffset != 20 {
		t.Fatalf("unexpected calls paging args: limit=%d offset=%d", svc.lastCallsLimit, svc.lastCallsOffset)
	}
	var body struct {
		Data struct {
			Items []ToolCall `json:"items"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(body.Data.Items) != 1 || body.Data.Items[0].SessionID != "s1" {
		t.Fatalf("unexpected items: %+v", body.Data.Items)
	}

	// 非 admin → 403
	memberReq := authedRequest(http.MethodGet, "/api/v1/admin/assistant/tool-calls", "")
	memberW := httptest.NewRecorder()
	h.AdminToolCalls(memberW, memberReq)
	if memberW.Code != http.StatusForbidden {
		t.Fatalf("member status = %d, want 403", memberW.Code)
	}

	// 非法状态 → 400
	badReq := authedRequest(http.MethodGet, "/api/v1/admin/assistant/tool-calls?status=bogus", "")
	middleware.GetUserClaims(badReq.Context()).Role = "admin"
	badW := httptest.NewRecorder()
	h.AdminToolCalls(badW, badReq)
	if badW.Code != http.StatusBadRequest {
		t.Fatalf("bad status code = %d, want 400", badW.Code)
	}
}

func TestHandlerReadOnlyToolsRecordAudit(t *testing.T) {
	middleware.SetServiceToken("svc-test-token")
	t.Cleanup(func() { middleware.SetServiceToken("") })
	for _, tc := range []struct {
		name     string
		path     string
		body     string
		runID    string
		toolName string
		call     func(*Handler, http.ResponseWriter, *http.Request)
	}{
		{"search_sessions", "/api/v1/assistant/tools/search-sessions",
			`{"user_id":"u1","query":"真空","limit":5,"run_id":"run-1"}`, "run-1", "search_my_sessions", (*Handler).SearchSessionsTool},
		{"my_todos", "/api/v1/assistant/tools/my-todos",
			`{"user_id":"u1","date":"2026-12-16","limit":5,"run_id":"run-2"}`, "run-2", "list_my_todos", (*Handler).MyTodosTool},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc := &fakeService{}
			h := NewHandler(svc)
			chained := middleware.ServiceToken()(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				tc.call(h, w, r)
			}))
			req := httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(tc.body))
			req.Header.Set("Authorization", "Bearer svc-test-token")
			w := httptest.NewRecorder()
			chained.ServeHTTP(w, req)
			if w.Code != http.StatusOK {
				t.Fatalf("status = %d body=%s", w.Code, w.Body.String())
			}
			if svc.recordedCount != 1 || svc.recordedRunID != tc.runID ||
				svc.recordedTool != tc.toolName || svc.recordedStatus != "success" {
				t.Fatalf("audit recorded = run=%q tool=%q status=%q count=%d",
					svc.recordedRunID, svc.recordedTool, svc.recordedStatus, svc.recordedCount)
			}
		})
	}
}

func TestHandlerMyTodosRequiresService(t *testing.T) {
	h := NewHandler(&fakeService{})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/assistant/tools/my-todos", strings.NewReader(`{"user_id":"u1"}`))
	w := httptest.NewRecorder()
	h.MyTodosTool(w, req)
	if w.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", w.Code)
	}
}

func TestHandlerStartRunStreamEmitsResult(t *testing.T) {
	h := NewHandler(&fakeService{})
	req := withParam(authedRequest(http.MethodPost, "/assistant/sessions/s1/runs/stream", `{"content":"hi"}`), "id", "s1")
	w := httptest.NewRecorder()
	h.StartRunStream(w, req)
	body := w.Body.String()
	for _, want := range []string{"event: start", "event: run", "event: delta", "event: result", "event: done"} {
		if !strings.Contains(body, want) {
			t.Fatalf("stream missing %q:\n%s", want, body)
		}
	}
	if ct := w.Header().Get("Content-Type"); !strings.Contains(ct, "text/event-stream") {
		t.Fatalf("content-type = %q", ct)
	}
}

func TestHandlerStartRunStreamCancelledEmitsResultNotError(t *testing.T) {
	h := NewHandler(&fakeService{cancelled: true})
	req := withParam(authedRequest(http.MethodPost, "/assistant/sessions/s1/runs/stream", `{"content":"hi"}`), "id", "s1")
	w := httptest.NewRecorder()
	h.StartRunStream(w, req)
	body := w.Body.String()
	for _, want := range []string{"event: run", "event: result", "event: done"} {
		if !strings.Contains(body, want) {
			t.Fatalf("stream missing %q:\n%s", want, body)
		}
	}
	if strings.Contains(body, "event: error") {
		t.Fatalf("cancelled run must not emit error event: %s", body)
	}
}

func TestHandlerCancelRun(t *testing.T) {
	svc := &fakeService{}
	h := NewHandler(svc)
	req := withParam(withParam(authedRequest(http.MethodPost, "/assistant/sessions/s1/runs/r1/cancel", ""), "id", "s1"), "runID", "r1")
	w := httptest.NewRecorder()
	h.CancelRun(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", w.Code, w.Body.String())
	}
	if svc.lastUser != "u1" {
		t.Fatalf("cancel user = %q", svc.lastUser)
	}
}

func TestHandlerCreateShare(t *testing.T) {
	h := NewHandler(&fakeService{})
	req := withParam(authedRequest(http.MethodPost, "/assistant/sessions/s1/shares", `{"expires_in_days":7}`), "id", "s1")
	w := httptest.NewRecorder()
	h.CreateShare(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), `"token":"tok"`) {
		t.Fatalf("body = %s", w.Body.String())
	}
}

func TestHandlerGetPublicShare(t *testing.T) {
	h := NewHandler(&fakeService{})
	req := withParam(httptest.NewRequest(http.MethodGet, "/assistant/shares/good-token-0123456789", nil), "token", "good-token-0123456789")
	w := httptest.NewRecorder()
	h.GetPublicShare(w, req)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), "分享会话") {
		t.Fatalf("status = %d body=%s", w.Code, w.Body.String())
	}
	req2 := withParam(httptest.NewRequest(http.MethodGet, "/assistant/shares/bad", nil), "token", "bad")
	w2 := httptest.NewRecorder()
	h.GetPublicShare(w2, req2)
	if w2.Code != http.StatusNotFound {
		t.Fatalf("bad token status = %d body=%s", w2.Code, w2.Body.String())
	}
}

type staticShareLimiter struct {
	allow   bool
	subject string
}

func (s *staticShareLimiter) Allow(_ context.Context, subject string) bool {
	s.subject = subject
	return s.allow
}

func TestHandlerGetPublicShareRateLimited(t *testing.T) {
	limiter := &staticShareLimiter{allow: false}
	h := NewHandler(&fakeService{})
	h.SetShareRateLimiter(limiter)
	req := withParam(httptest.NewRequest(http.MethodGet, "/api/v1/assistant/shares/tok", nil), "token", "tok")
	req.RemoteAddr = "10.0.0.9:5555"
	w := httptest.NewRecorder()
	h.GetPublicShare(w, req)
	if w.Code != http.StatusTooManyRequests || !strings.Contains(w.Body.String(), "rate_limited") {
		t.Fatalf("status = %d body=%s", w.Code, w.Body.String())
	}
	if w.Header().Get("Retry-After") != "60" {
		t.Fatalf("Retry-After = %q, want 60", w.Header().Get("Retry-After"))
	}
	if limiter.subject != "ip:10.0.0.9" {
		t.Fatalf("limiter subject = %q, want ip:10.0.0.9", limiter.subject)
	}
	limiter.allow = true
	req2 := withParam(httptest.NewRequest(http.MethodGet, "/api/v1/assistant/shares/tok", nil), "token", "tok")
	req2.RemoteAddr = "10.0.0.9:5555"
	w2 := httptest.NewRecorder()
	h.GetPublicShare(w2, req2)
	if w2.Code != http.StatusOK || !strings.Contains(w2.Body.String(), "分享会话") {
		t.Fatalf("allowed status = %d body=%s", w2.Code, w2.Body.String())
	}
}

func TestHandlerCreateAttachment(t *testing.T) {
	h := NewHandler(&fakeService{})
	req := withParam(authedRequest(http.MethodPost, "/assistant/sessions/s1/attachments",
		`{"filename":"notes.txt","content":"hello"}`), "id", "s1")
	w := httptest.NewRecorder()
	h.CreateAttachment(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), `"filename":"notes.txt"`) {
		t.Fatalf("body = %s", w.Body.String())
	}
	if strings.Contains(w.Body.String(), `"content"`) {
		t.Fatalf("attachment response must not include content: %s", w.Body.String())
	}
}

func TestHandlerListAttachments(t *testing.T) {
	h := NewHandler(&fakeService{})
	req := withParam(authedRequest(http.MethodGet, "/assistant/sessions/s1/attachments", ""), "id", "s1")
	w := httptest.NewRecorder()
	h.ListAttachments(w, req)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"items"`) {
		t.Fatalf("status = %d body=%s", w.Code, w.Body.String())
	}
}

func TestHandlerAdminSessionDetail(t *testing.T) {
	h := NewHandler(&fakeService{})
	req := withParam(authedRequest(http.MethodGet, "/admin/assistant/sessions/sess_other", ""), "id", "sess_other")
	w := httptest.NewRecorder()
	h.AdminSessionDetail(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", w.Code, w.Body.String())
	}
	body := w.Body.String()
	for _, want := range []string{"他人会话", "user_other", "他人的回答"} {
		if !strings.Contains(body, want) {
			t.Fatalf("body missing %q: %s", want, body)
		}
	}
	req2 := withParam(authedRequest(http.MethodGet, "/admin/assistant/sessions/missing", ""), "id", "missing")
	w2 := httptest.NewRecorder()
	h.AdminSessionDetail(w2, req2)
	if w2.Code != http.StatusNotFound {
		t.Fatalf("missing session status = %d body=%s", w2.Code, w2.Body.String())
	}
}

func TestHandlerStats(t *testing.T) {
	h := NewHandler(&fakeService{})
	req := authedRequest(http.MethodGet, "/api/v1/admin/assistant/stats?days=30", "")
	middleware.GetUserClaims(req.Context()).Role = "admin"
	w := httptest.NewRecorder()
	h.Stats(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d", w.Code)
	}
	var body struct {
		Data Stats `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.Data.WindowDays != 30 || body.Data.PendingToolCalls != 1 {
		t.Fatalf("unexpected stats: %+v", body.Data)
	}
}

func TestHandlerStatsForbidsNonAdmin(t *testing.T) {
	h := NewHandler(&fakeService{})
	req := authedRequest(http.MethodGet, "/api/v1/admin/assistant/stats", "")
	w := httptest.NewRecorder()
	h.Stats(w, req)
	if w.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", w.Code)
	}
}

func TestHandlerUsageReturnsLimit(t *testing.T) {
	h := NewHandler(&fakeService{})
	req := authedRequest(http.MethodGet, "/assistant/usage", "")
	w := httptest.NewRecorder()
	h.Usage(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d", w.Code)
	}
	var body struct {
		Data Usage `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.Data.RunLimit != 100 || body.Data.Runs != 1 {
		t.Fatalf("unexpected usage: %+v", body.Data)
	}
}

func TestHandlerMessagesPagination(t *testing.T) {
	svc := &fakeService{messagesPage: MessagePage{
		Items:   []Message{{ID: "m2", Role: "assistant", Content: "最新回答"}},
		HasMore: true,
	}}
	h := NewHandler(svc)
	before := "00000000-0000-0000-0000-000000000001"
	req := withParam(authedRequest(http.MethodGet,
		"/assistant/sessions/s1/messages?limit=20&before="+before, ""), "id", "s1")
	w := httptest.NewRecorder()
	h.Messages(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", w.Code, w.Body.String())
	}
	if svc.lastMessagesLimit != 20 || svc.lastMessagesBefore != before {
		t.Fatalf("unexpected paging args: limit=%d before=%q", svc.lastMessagesLimit, svc.lastMessagesBefore)
	}
	body := w.Body.String()
	if !strings.Contains(body, `"has_more":true`) || !strings.Contains(body, `"最新回答"`) {
		t.Fatalf("unexpected body: %s", body)
	}
}

func TestHandlerMessagesWithoutLimitKeepsLegacyAll(t *testing.T) {
	svc := &fakeService{messagesPage: MessagePage{Items: []Message{{ID: "m1", Role: "user", Content: "旧问题"}}}}
	h := NewHandler(svc)
	req := withParam(authedRequest(http.MethodGet, "/assistant/sessions/s1/messages", ""), "id", "s1")
	w := httptest.NewRecorder()
	h.Messages(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", w.Code, w.Body.String())
	}
	if svc.lastMessagesLimit != 0 || svc.lastMessagesBefore != "" {
		t.Fatalf("unexpected paging args: limit=%d before=%q", svc.lastMessagesLimit, svc.lastMessagesBefore)
	}
	if !strings.Contains(w.Body.String(), `"has_more":false`) || !strings.Contains(w.Body.String(), `"旧问题"`) {
		t.Fatalf("unexpected body: %s", w.Body.String())
	}
}

func TestHandlerMessagesRejectsInvalidLimit(t *testing.T) {
	for _, raw := range []string{"abc", "0", "-1"} {
		svc := &fakeService{}
		h := NewHandler(svc)
		req := withParam(authedRequest(http.MethodGet, "/assistant/sessions/s1/messages?limit="+raw, ""), "id", "s1")
		w := httptest.NewRecorder()
		h.Messages(w, req)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("limit=%s status = %d body=%s", raw, w.Code, w.Body.String())
		}
		if svc.lastMessagesLimit != 0 {
			t.Fatalf("limit=%s should not call service, got lastLimit=%d", raw, svc.lastMessagesLimit)
		}
	}
}
