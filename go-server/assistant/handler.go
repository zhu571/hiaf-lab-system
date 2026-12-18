package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/zhu571/hiaf-lab-system/go-server/common"
	"github.com/zhu571/hiaf-lab-system/go-server/middleware"
)

// serviceAPI 是 Handler 依赖的窄接口，便于 HTTP 层注入 fake。
type serviceAPI interface {
	Create(ctx context.Context, userID string, req CreateSessionRequest) (*Session, error)
	List(ctx context.Context, userID, status, query string, limit int) ([]Session, error)
	ListPage(ctx context.Context, userID, status, query string, limit, offset int) ([]Session, error)
	Get(ctx context.Context, userID, id string) (*Session, error)
	Update(ctx context.Context, userID, id string, req UpdateSessionRequest) (*Session, error)
	Archive(ctx context.Context, userID, id string) error
	Messages(ctx context.Context, userID, id string) ([]Message, error)
	MessagesPage(ctx context.Context, userID, id string, limit int, beforeID string) (MessagePage, error)
	AddMessage(ctx context.Context, userID, id, content string) (*Message, error)
	StartRun(ctx context.Context, userID, sessionID, content string) (*RunResult, error)
	StartRunStream(ctx context.Context, userID, sessionID, content string, onDelta func(string) error) (*RunResult, error)
	StartRunStreamWithRun(ctx context.Context, userID, sessionID, content string, onRun func(string), onDelta func(string) error) (*RunResult, error)
	CancelRun(ctx context.Context, userID, role, sessionID, runID string) error
	Usage(ctx context.Context, userID string) (Usage, error)
	Export(ctx context.Context, userID, id string) (string, error)
	Summarize(ctx context.Context, userID, id string) (*Session, error)
	SearchForTool(ctx context.Context, userID, query string, limit int) ([]Session, error)
	SearchProject(ctx context.Context, userID, projectID, query string, limit int) ([]ToolRecord, error)
	RecordToolCall(ctx context.Context, runID, toolName string, params, result []byte, status string, durationMS int, requestID string) error
	ProposeLog(ctx context.Context, userID, projectID, content, runID string) (string, error)
	ToolCalls(ctx context.Context, userID, sessionID string) ([]ToolCall, error)
	ApproveToolCall(ctx context.Context, approverID, role, sessionID, toolID string) (*ToolCall, error)
	RejectToolCall(ctx context.Context, approverID, role, sessionID, toolID string) error
	Stats(ctx context.Context, role string, days int) (Stats, error)
	AllToolCalls(ctx context.Context, role, status string, days, limit int) ([]ToolCall, error)
	AllToolCallsPage(ctx context.Context, role, status string, days, limit, offset int) ([]ToolCall, error)
	ListMyTodos(ctx context.Context, userID, date string, limit int) ([]ToolRecord, error)
	CreateShare(ctx context.Context, userID, sessionID string, expiresInDays int) (*ShareCreated, error)
	ListShares(ctx context.Context, userID, sessionID string) ([]Share, error)
	RevokeShare(ctx context.Context, userID, role, sessionID, shareID string) error
	GetPublicShare(ctx context.Context, token string) (*SharedSession, error)
	CreateAttachment(ctx context.Context, userID, sessionID string, req CreateAttachmentRequest) (*Attachment, error)
	ListAttachments(ctx context.Context, userID, sessionID string) ([]Attachment, error)
	DeleteAttachment(ctx context.Context, userID, role, sessionID, attachmentID string) error
	AdminSessionDetail(ctx context.Context, sessionID string) (*AdminSessionDetail, error)
}

type Handler struct {
	svc          serviceAPI
	shareLimiter shareRateLimiter
}

func NewHandler(svc serviceAPI) *Handler { return &Handler{svc: svc} }

// shareRateLimiter 是公开分享链接的每 IP 限流器（common.RateLimitStore 满足该接口）。
type shareRateLimiter interface {
	Allow(ctx context.Context, subject string) bool
}

// SetShareRateLimiter 注入公开分享链接的限流器（按 client IP，120 次/分钟）。
func (h *Handler) SetShareRateLimiter(limiter shareRateLimiter) { h.shareLimiter = limiter }

func (h *Handler) List(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserClaims(r.Context()).UserID
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	items, err := h.svc.ListPage(r.Context(), userID, r.URL.Query().Get("status"), r.URL.Query().Get("q"), limit, offset)
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, map[string]any{"items": items})
}

func (h *Handler) Create(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserClaims(r.Context()).UserID
	var req CreateSessionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "请求体格式错误", nil)
		return
	}
	sess, err := h.svc.Create(r.Context(), userID, req)
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, sess)
}

func (h *Handler) Get(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserClaims(r.Context()).UserID
	sess, err := h.svc.Get(r.Context(), userID, chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, sess)
}

func (h *Handler) Update(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserClaims(r.Context()).UserID
	var req UpdateSessionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "请求体格式错误", nil)
		return
	}
	sess, err := h.svc.Update(r.Context(), userID, chi.URLParam(r, "id"), req)
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, sess)
}

func (h *Handler) Archive(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserClaims(r.Context()).UserID
	if err := h.svc.Archive(r.Context(), userID, chi.URLParam(r, "id")); err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, map[string]bool{"archived": true})
}

func (h *Handler) Messages(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserClaims(r.Context()).UserID
	limit := 0
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "limit 必须为正整数", nil)
			return
		}
		limit = n
	}
	page, err := h.svc.MessagesPage(r.Context(), userID, chi.URLParam(r, "id"), limit, r.URL.Query().Get("before"))
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, page)
}

func (h *Handler) AddMessage(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserClaims(r.Context()).UserID
	var req CreateMessageRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "请求体格式错误", nil)
		return
	}
	m, err := h.svc.AddMessage(r.Context(), userID, chi.URLParam(r, "id"), req.Content)
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, m)
}

func (h *Handler) StartRun(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	var req CreateRunRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "请求体格式错误", nil)
		return
	}
	result, err := h.svc.StartRun(WithUserRole(r.Context(), claims.Role), claims.UserID, chi.URLParam(r, "id"), req.Content)
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, result)
}

func (h *Handler) Usage(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	usage, err := h.svc.Usage(WithUserRole(r.Context(), claims.Role), claims.UserID)
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, usage)
}

// AdminToolCalls 管理员跨用户工具调用列表（可按 status / days / limit 过滤）。
func (h *Handler) AdminToolCalls(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	days, _ := strconv.Atoi(r.URL.Query().Get("days"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	items, err := h.svc.AllToolCallsPage(r.Context(), claims.Role, r.URL.Query().Get("status"), days, limit, offset)
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, map[string]any{"items": items})
}

// Stats 返回管理员视角的助手汇总（窗口内会话/run/工具审批计数）。
func (h *Handler) Stats(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	days, _ := strconv.Atoi(r.URL.Query().Get("days"))
	st, err := h.svc.Stats(r.Context(), claims.Role, days)
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, st)
}

func (h *Handler) Export(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserClaims(r.Context()).UserID
	id := chi.URLParam(r, "id")
	md, err := h.svc.Export(r.Context(), userID, id)
	if err != nil {
		writeError(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", "assistant-"+id+".md"))
	_, _ = w.Write([]byte(md))
}

func (h *Handler) StartRunStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		common.WriteError(w, r, http.StatusInternalServerError, "stream_unsupported", "SSE 不可用", nil)
		return
	}
	userID := middleware.GetUserClaims(r.Context()).UserID
	role := middleware.GetUserClaims(r.Context()).Role
	var req CreateRunRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "请求体格式错误", nil)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	fmt.Fprint(w, "event: start\ndata: {\"status\":\"running\"}\n\n")
	flusher.Flush()

	type outcome struct {
		result *RunResult
		err    error
	}
	done := make(chan outcome, 1)
	deltas := make(chan string, 32)
	runIDs := make(chan string, 1)
	streamCtx, cancel := context.WithCancel(WithUserRole(context.WithoutCancel(r.Context()), role))
	defer cancel()
	go func() {
		result, err := h.svc.StartRunStreamWithRun(streamCtx, userID, chi.URLParam(r, "id"), req.Content,
			func(runID string) {
				select {
				case runIDs <- runID:
				case <-streamCtx.Done():
				}
			},
			func(delta string) error {
				select {
				case deltas <- delta:
					return nil
				case <-streamCtx.Done():
					return streamCtx.Err()
				}
			})
		done <- outcome{result: result, err: err}
	}()

	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	enc := json.NewEncoder(w)
	for {
		select {
		case <-r.Context().Done():
			return
		case runID := <-runIDs:
			fmt.Fprint(w, "event: run\ndata: ")
			_ = enc.Encode(map[string]string{"run_id": runID})
			fmt.Fprint(w, "\n")
			flusher.Flush()
		case delta := <-deltas:
			fmt.Fprint(w, "event: delta\ndata: ")
			_ = enc.Encode(map[string]string{"delta": delta})
			fmt.Fprint(w, "\n")
			flusher.Flush()
		case <-ticker.C:
			fmt.Fprint(w, ": heartbeat\n\n")
			flusher.Flush()
		case out := <-done:
			// 先把缓冲区内未发送的增量发完，避免 result 抢先导致尾部 delta 丢失。
		drainDeltas:
			for {
				select {
				case delta := <-deltas:
					fmt.Fprint(w, "event: delta\ndata: ")
					_ = enc.Encode(map[string]string{"delta": delta})
					fmt.Fprint(w, "\n")
					flusher.Flush()
				default:
					break drainDeltas
				}
			}
			if out.err != nil && !errors.Is(out.err, ErrCancelled) {
				code, message := streamError(out.err)
				fmt.Fprint(w, "event: error\ndata: ")
				_ = enc.Encode(map[string]string{"code": code, "message": message})
				fmt.Fprint(w, "\n")
				flusher.Flush()
				return
			}
			if out.result != nil {
				fmt.Fprint(w, "event: result\ndata: ")
				_ = enc.Encode(out.result)
				fmt.Fprint(w, "\n")
			}
			fmt.Fprint(w, "event: done\ndata: {}\n\n")
			flusher.Flush()
			return
		}
	}
}

// CancelRun 取消会话内正在运行的 run（仅发起人本人或 maintainer/admin）。
func (h *Handler) CancelRun(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	if err := h.svc.CancelRun(r.Context(), claims.UserID, claims.Role, chi.URLParam(r, "id"), chi.URLParam(r, "runID")); err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, map[string]bool{"cancelled": true})
}

func streamError(err error) (string, string) {
	switch {
	case errors.Is(err, ErrCancelled):
		return "cancelled", "已停止生成"
	case errors.Is(err, ErrQuota):
		return "quota_exceeded", "今日 AI 助手次数已用完"
	case errors.Is(err, ErrUpstream):
		return "upstream_error", "AI 服务暂时不可用"
	case errors.Is(err, ErrNotFound):
		return "not_found", "会话不存在"
	case errors.Is(err, ErrForbidden):
		return "permission_denied", "无权操作该会话"
	case errors.Is(err, ErrInvalid):
		return "invalid_request", "参数不合法"
	default:
		return "internal_error", "服务器内部错误"
	}
}

func (h *Handler) SearchSessionsTool(w http.ResponseWriter, r *http.Request) {
	if !middleware.IsServiceCall(r.Context()) {
		common.WriteError(w, r, http.StatusForbidden, "permission_denied", "仅内部服务可调用", nil)
		return
	}
	var req struct {
		UserID string `json:"user_id"`
		Query  string `json:"query"`
		Limit  int    `json:"limit"`
		RunID  string `json:"run_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "请求体格式错误", nil)
		return
	}
	start := time.Now()
	sessions, err := h.svc.SearchForTool(r.Context(), req.UserID, req.Query, req.Limit)
	params, _ := json.Marshal(map[string]any{"query": req.Query, "limit": req.Limit})
	if err != nil {
		_ = h.svc.RecordToolCall(r.Context(), req.RunID, "search_my_sessions", params, []byte(`{"error":"tool_failed"}`),
			"failed", int(time.Since(start).Milliseconds()), common.GetRequestID(r.Context()))
		writeError(w, r, err)
		return
	}
	result, _ := json.Marshal(sessions)
	_ = h.svc.RecordToolCall(r.Context(), req.RunID, "search_my_sessions", params, result,
		"success", int(time.Since(start).Milliseconds()), common.GetRequestID(r.Context()))
	common.WriteSuccess(w, r, map[string]any{"items": sessions})
}

func (h *Handler) SearchProjectTool(w http.ResponseWriter, r *http.Request) {
	if !middleware.IsServiceCall(r.Context()) {
		common.WriteError(w, r, http.StatusForbidden, "permission_denied", "仅内部服务可调用", nil)
		return
	}
	var req struct {
		UserID    string `json:"user_id"`
		ProjectID string `json:"project_id"`
		Query     string `json:"query"`
		Limit     int    `json:"limit"`
		RunID     string `json:"run_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "请求体格式错误", nil)
		return
	}
	start := time.Now()
	records, err := h.svc.SearchProject(r.Context(), req.UserID, req.ProjectID, req.Query, req.Limit)
	params, _ := json.Marshal(map[string]any{"query": req.Query, "limit": req.Limit})
	status, result := "success", []byte("[]")
	if err != nil {
		status, result = "failed", []byte(`{"error":"tool_failed"}`)
		_ = h.svc.RecordToolCall(r.Context(), req.RunID, "search_project_records", params, result,
			status, int(time.Since(start).Milliseconds()), common.GetRequestID(r.Context()))
		writeError(w, r, err)
		return
	}
	result, _ = json.Marshal(records)
	_ = h.svc.RecordToolCall(r.Context(), req.RunID, "search_project_records", params, result,
		status, int(time.Since(start).Milliseconds()), common.GetRequestID(r.Context()))
	common.WriteSuccess(w, r, map[string]any{"items": records})
}

func (h *Handler) ProposeLogTool(w http.ResponseWriter, r *http.Request) {
	if !middleware.IsServiceCall(r.Context()) {
		common.WriteError(w, r, http.StatusForbidden, "permission_denied", "仅内部服务可调用", nil)
		return
	}
	var req struct {
		UserID    string `json:"user_id"`
		ProjectID string `json:"project_id"`
		Content   string `json:"content"`
		RunID     string `json:"run_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "请求体格式错误", nil)
		return
	}
	id, err := h.svc.ProposeLog(r.Context(), req.UserID, req.ProjectID, req.Content, req.RunID)
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, map[string]string{"tool_call_id": id, "status": "pending_approval"})
}

// MyTodosTool 是内部只读工具：返回当前用户某天的待办（仅 SERVICE_TOKEN）。
func (h *Handler) MyTodosTool(w http.ResponseWriter, r *http.Request) {
	if !middleware.IsServiceCall(r.Context()) {
		common.WriteError(w, r, http.StatusForbidden, "permission_denied", "仅内部服务可调用", nil)
		return
	}
	var req struct {
		UserID string `json:"user_id"`
		Date   string `json:"date"`
		Limit  int    `json:"limit"`
		RunID  string `json:"run_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "请求体格式错误", nil)
		return
	}
	start := time.Now()
	items, err := h.svc.ListMyTodos(r.Context(), req.UserID, req.Date, req.Limit)
	params, _ := json.Marshal(map[string]any{"date": req.Date, "limit": req.Limit})
	if err != nil {
		_ = h.svc.RecordToolCall(r.Context(), req.RunID, "list_my_todos", params, []byte(`{"error":"tool_failed"}`),
			"failed", int(time.Since(start).Milliseconds()), common.GetRequestID(r.Context()))
		writeError(w, r, err)
		return
	}
	result, _ := json.Marshal(items)
	_ = h.svc.RecordToolCall(r.Context(), req.RunID, "list_my_todos", params, result,
		"success", int(time.Since(start).Milliseconds()), common.GetRequestID(r.Context()))
	common.WriteSuccess(w, r, map[string]any{"items": items})
}

// CreateShare 为当前会话创建只读分享链接。
func (h *Handler) CreateShare(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	var req CreateShareRequest
	if r.Body != nil {
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
			common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "请求体格式错误", nil)
			return
		}
	}
	share, err := h.svc.CreateShare(r.Context(), claims.UserID, chi.URLParam(r, "id"), req.ExpiresInDays)
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, share)
}

func (h *Handler) ListShares(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	shares, err := h.svc.ListShares(r.Context(), claims.UserID, chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, map[string]any{"items": shares})
}

func (h *Handler) RevokeShare(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	if err := h.svc.RevokeShare(r.Context(), claims.UserID, claims.Role, chi.URLParam(r, "id"), chi.URLParam(r, "shareID")); err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, map[string]bool{"revoked": true})
}

// GetPublicShare 公开只读分享内容（路由不挂在登录鉴权组内）。
func (h *Handler) GetPublicShare(w http.ResponseWriter, r *http.Request) {
	if h.shareLimiter != nil {
		ip, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil || ip == "" {
			ip = r.RemoteAddr
		}
		if !h.shareLimiter.Allow(r.Context(), "ip:"+ip) {
			w.Header().Set("Retry-After", "60")
			common.WriteError(w, r, http.StatusTooManyRequests, "rate_limited", "请求过于频繁，请稍后再试", nil)
			return
		}
	}
	share, err := h.svc.GetPublicShare(r.Context(), chi.URLParam(r, "token"))
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, share)
}

// CreateAttachment 上传会话参考资料文本附件（JSON：filename + content）。
func (h *Handler) CreateAttachment(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	r.Body = http.MaxBytesReader(w, r.Body, maxAttachmentBytes+64*1024)
	var req CreateAttachmentRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "请求体格式错误", nil)
		return
	}
	att, err := h.svc.CreateAttachment(r.Context(), claims.UserID, chi.URLParam(r, "id"), req)
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, att)
}

func (h *Handler) ListAttachments(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	atts, err := h.svc.ListAttachments(r.Context(), claims.UserID, chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, map[string]any{"items": atts})
}

func (h *Handler) DeleteAttachment(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	if err := h.svc.DeleteAttachment(r.Context(), claims.UserID, claims.Role, chi.URLParam(r, "id"), chi.URLParam(r, "attachmentID")); err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, map[string]bool{"deleted": true})
}

// AdminSessionDetail 管理员只读查看任意会话（含消息与附件元数据，不含附件正文）。
// 每次读取显式写审计（action=assistant.admin_session_read，detail 只记 session_id，不记消息内容）。
func (h *Handler) AdminSessionDetail(w http.ResponseWriter, r *http.Request) {
	sessionID := chi.URLParam(r, "id")
	middleware.SetAuditAction(r.Context(), "assistant.admin_session_read")
	middleware.SetAuditDetail(r.Context(), map[string]any{"session_id": sessionID})
	detail, err := h.svc.AdminSessionDetail(r.Context(), sessionID)
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, detail)
}

func (h *Handler) ToolCalls(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserClaims(r.Context()).UserID
	calls, err := h.svc.ToolCalls(r.Context(), userID, chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, map[string]any{"items": calls})
}

func (h *Handler) ApproveToolCall(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	tc, err := h.svc.ApproveToolCall(r.Context(), claims.UserID, claims.Role, chi.URLParam(r, "id"), chi.URLParam(r, "toolID"))
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, tc)
}

func (h *Handler) RejectToolCall(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetUserClaims(r.Context())
	if err := h.svc.RejectToolCall(r.Context(), claims.UserID, claims.Role, chi.URLParam(r, "id"), chi.URLParam(r, "toolID")); err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, map[string]bool{"rejected": true})
}

func (h *Handler) Summarize(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserClaims(r.Context()).UserID
	sess, err := h.svc.Summarize(r.Context(), userID, chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, r, err)
		return
	}
	common.WriteSuccess(w, r, sess)
}

func writeError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		common.WriteError(w, r, http.StatusNotFound, "not_found", "会话不存在", nil)
	case errors.Is(err, ErrForbidden):
		common.WriteError(w, r, http.StatusForbidden, "permission_denied", "无权操作该会话", nil)
	case errors.Is(err, ErrProjectUnsupported):
		common.WriteError(w, r, http.StatusBadRequest, "not_supported", "项目共享会话暂未开放", nil)
	case errors.Is(err, ErrInvalid):
		common.WriteError(w, r, http.StatusBadRequest, "invalid_request", "参数不合法", nil)
	case errors.Is(err, ErrUpstream):
		common.WriteError(w, r, http.StatusBadGateway, "upstream_error", "AI 服务暂时不可用", nil)
	case errors.Is(err, ErrQuota):
		common.WriteError(w, r, http.StatusTooManyRequests, "quota_exceeded", "今日 AI 助手次数已用完", nil)
	default:
		common.WriteError(w, r, http.StatusInternalServerError, "internal_error", "服务器内部错误", nil)
	}
}
