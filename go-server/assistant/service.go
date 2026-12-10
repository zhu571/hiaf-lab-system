package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

var (
	ErrNotFound           = errors.New("assistant session not found")
	ErrForbidden          = errors.New("assistant session forbidden")
	ErrInvalid            = errors.New("invalid assistant request")
	ErrProjectUnsupported = errors.New("project sessions are not enabled yet")
	ErrUpstream           = errors.New("assistant upstream unavailable")
	ErrQuota              = errors.New("assistant daily quota exceeded")
)

const defaultDailyRuns = 100

// ProjectAccessChecker 由 main 注入，assistant 不直接读项目表。
type ProjectAccessChecker interface {
	CanReadProject(ctx context.Context, userID, projectID string) (bool, error)
}

const (
	statusActive   = "active"
	statusArchived = "archived"
	maxContentLen  = 20000
)

type Service struct {
	repo     *Repository
	replier  Replier
	projects ProjectAccessChecker
	tools    ProjectToolProvider
}

func NewService(repo *Repository) *Service { return &Service{repo: repo} }

// SetToolProvider 注入只读业务工具提供者（main 构造期桥接各模块）。
func (s *Service) SetToolProvider(p ProjectToolProvider) { s.tools = p }

// SetReplier 注入真实 LLM 客户端；未注入时 StartRun 返回明确的占位回复。
func (s *Service) SetReplier(r Replier) { s.replier = r }

// SetProjectAccessChecker 注入项目成员校验；未注入时项目会话不可用。
func (s *Service) SetProjectAccessChecker(c ProjectAccessChecker) { s.projects = c }

func (s *Service) Create(ctx context.Context, userID string, req CreateSessionRequest) (*Session, error) {
	var projectID *string
	if id := strings.TrimSpace(req.ProjectID); id != "" {
		if s.projects == nil {
			return nil, ErrProjectUnsupported
		}
		ok, err := s.projects.CanReadProject(ctx, userID, id)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, ErrForbidden
		}
		projectID = &id
	}
	title := strings.TrimSpace(req.Title)
	if len([]rune(title)) > 200 {
		return nil, ErrInvalid
	}
	if title == "" {
		title = "新会话"
	}
	sess := &Session{UserID: userID, Title: title, ProjectID: projectID}
	if err := s.repo.CreateSession(ctx, sess); err != nil {
		return nil, err
	}
	return sess, nil
}

func (s *Service) List(ctx context.Context, userID, status, query string, limit int) ([]Session, error) {
	if status != "" && status != statusActive && status != statusArchived {
		return nil, ErrInvalid
	}
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	items, err := s.repo.ListVisibleSessions(ctx, userID, status, strings.TrimSpace(query), limit)
	if err != nil {
		return nil, err
	}
	out := make([]Session, 0, len(items))
	for _, sess := range items {
		if sess.UserID == userID {
			out = append(out, sess)
			continue
		}
		if sess.ProjectID == nil || s.projects == nil {
			continue
		}
		ok, err := s.projects.CanReadProject(ctx, userID, *sess.ProjectID)
		if err != nil {
			return nil, err
		}
		if ok {
			out = append(out, sess)
		}
	}
	return out, nil
}

func (s *Service) Get(ctx context.Context, userID, id string) (*Session, error) {
	sess, err := s.repo.GetSessionAny(ctx, id)
	if err != nil {
		return nil, err
	}
	if sess == nil {
		return nil, ErrNotFound
	}
	if sess.UserID == userID {
		return sess, nil
	}
	if sess.ProjectID != nil && s.projects != nil {
		ok, err := s.projects.CanReadProject(ctx, userID, *sess.ProjectID)
		if err != nil {
			return nil, err
		}
		if ok {
			return sess, nil
		}
	}
	return nil, ErrNotFound
}

func (s *Service) Update(ctx context.Context, userID, id string, req UpdateSessionRequest) (*Session, error) {
	if req.Title != nil {
		title := strings.TrimSpace(*req.Title)
		if title == "" || len([]rune(title)) > 200 {
			return nil, ErrInvalid
		}
		req.Title = &title
	}
	if req.Status != nil && *req.Status != statusActive && *req.Status != statusArchived {
		return nil, ErrInvalid
	}
	sess, err := s.repo.UpdateSession(ctx, userID, id, req.Title, req.Status)
	if err != nil {
		return nil, err
	}
	if sess == nil {
		return nil, ErrNotFound
	}
	return sess, nil
}

func (s *Service) Archive(ctx context.Context, userID, id string) error {
	archived := statusArchived
	sess, err := s.repo.UpdateSession(ctx, userID, id, nil, &archived)
	if err != nil {
		return err
	}
	if sess == nil {
		return ErrNotFound
	}
	return nil
}

func (s *Service) Messages(ctx context.Context, userID, id string) ([]Message, error) {
	if _, err := s.Get(ctx, userID, id); err != nil {
		return nil, err
	}
	return s.repo.ListMessagesBySession(ctx, id)
}

func (s *Service) Usage(ctx context.Context, userID string) (Usage, error) {
	usage, err := s.repo.TodayUsage(ctx, userID)
	if err != nil {
		return Usage{}, err
	}
	usage.RunLimit = defaultDailyRuns
	return usage, nil
}

// SearchForTool 供 py-agent 只读工具按用户搜索自己的会话。
func (s *Service) SearchForTool(ctx context.Context, userID, query string, limit int) ([]Session, error) {
	if len(userID) != 36 {
		return nil, ErrInvalid
	}
	if limit <= 0 || limit > 10 {
		limit = 5
	}
	return s.List(ctx, userID, "", query, limit)
}

// SearchProject 通过注入的业务桥接执行只读项目检索。
func (s *Service) SearchProject(ctx context.Context, userID, projectID, query string, limit int) ([]ToolRecord, error) {
	if s.tools == nil {
		return nil, ErrUpstream
	}
	if len(userID) != 36 || len(projectID) != 36 {
		return nil, ErrInvalid
	}
	if limit <= 0 || limit > 10 {
		limit = 5
	}
	return s.tools.SearchProject(ctx, userID, projectID, query, limit)
}

// RecordToolCall 记录一次工具调用（失败仅记日志，不影响工具结果）。
func (s *Service) RecordToolCall(ctx context.Context, runID, toolName string, params, result []byte, status string, durationMS int, requestID string) error {
	if runID == "" {
		return nil
	}
	return s.repo.RecordToolCall(ctx, runID, toolName, params, result, status, durationMS, requestID)
}

// Summarize 用现有 LLM 端点生成会话摘要并持久化。
func (s *Service) Summarize(ctx context.Context, userID, id string) (*Session, error) {
	ctx = WithUserID(ctx, userID)
	sess, err := s.Get(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	if s.replier == nil {
		return nil, ErrUpstream
	}
	msgs, err := s.repo.ListMessagesBySession(ctx, id)
	if err != nil {
		return nil, err
	}
	if len(msgs) == 0 {
		return nil, ErrInvalid
	}
	if len(msgs) > 40 {
		msgs = msgs[len(msgs)-40:]
	}
	var transcript strings.Builder
	for _, m := range msgs {
		fmt.Fprintf(&transcript, "%s: %s\n", m.Role, m.Content)
	}
	prompt := "请用不超过 200 字总结以下对话，保留关键结论、数据要点和待办事项：\n\n" + transcript.String()
	summary, err := s.replier.Reply(ctx, []Message{{Role: "user", Content: prompt}})
	if err != nil {
		return nil, ErrUpstream
	}
	if err := s.repo.UpdateSummary(ctx, id, summary, msgs[len(msgs)-1].ID); err != nil {
		return nil, err
	}
	sess.Summary = summary
	return sess, nil
}

// Export 生成 Markdown 会话记录（只读）。
func (s *Service) Export(ctx context.Context, userID, id string) (string, error) {
	sess, err := s.Get(ctx, userID, id)
	if err != nil {
		return "", err
	}
	msgs, err := s.repo.ListMessagesBySession(ctx, id)
	if err != nil {
		return "", err
	}
	var b strings.Builder
	fmt.Fprintf(&b, "# %s\n\n", sess.Title)
	for _, m := range msgs {
		fmt.Fprintf(&b, "## %s\n\n%s\n\n", m.Role, m.Content)
	}
	return b.String(), nil
}

func (s *Service) AddMessage(ctx context.Context, userID, id, content string) (*Message, error) {
	content = strings.TrimSpace(content)
	if content == "" || len([]rune(content)) > maxContentLen {
		return nil, ErrInvalid
	}
	if _, err := s.Get(ctx, userID, id); err != nil {
		return nil, err
	}
	m, err := s.repo.AddUserMessageToSession(ctx, id, userID, content)
	if err != nil {
		return nil, err
	}
	return m, nil
}

// StartRun 记录一次用户提问并返回一条明确的占位 assistant 回复。
// 真实 LLM/tool 循环接入后替换本方法内部实现，API 形状保持不变。
func (s *Service) StartRun(ctx context.Context, userID, sessionID, content string) (*RunResult, error) {
	return s.startRun(ctx, userID, sessionID, content, nil)
}

// StartRunStream 与 StartRun 相同，但把增量文本回调给调用方。
func (s *Service) StartRunStream(ctx context.Context, userID, sessionID, content string, onDelta func(string) error) (*RunResult, error) {
	return s.startRun(ctx, userID, sessionID, content, onDelta)
}

func (s *Service) reply(ctx context.Context, history []Message, onDelta func(string) error) (string, error) {
	if stream, ok := s.replier.(StreamingReplier); ok && onDelta != nil {
		return stream.ReplyStream(ctx, history, onDelta)
	}
	answer, err := s.replier.Reply(ctx, history)
	if err == nil && onDelta != nil {
		if deltaErr := onDelta(answer); deltaErr != nil {
			return "", deltaErr
		}
	}
	return answer, err
}

func (s *Service) startRun(ctx context.Context, userID, sessionID, content string, onDelta func(string) error) (*RunResult, error) {
	ctx = WithUserID(ctx, userID)
	sess, err := s.Get(ctx, userID, sessionID)
	if err != nil {
		return nil, err
	}
	if sess.Status != statusActive {
		return nil, ErrInvalid
	}
	if usage, err := s.repo.TodayUsage(ctx, userID); err == nil && usage.Runs >= defaultDailyRuns {
		return nil, ErrQuota
	}
	userMsg, err := s.AddMessage(ctx, userID, sessionID, content)
	if err != nil {
		return nil, err
	}
	run := &Run{SessionID: sessionID, UserID: userID, Model: "placeholder", PromptVersion: "assistant-placeholder-v1"}
	if err := s.repo.CreateRun(ctx, run); err != nil {
		return nil, err
	}
	ctx = WithRunID(ctx, run.ID)
	if sess.ProjectID != nil {
		ctx = WithProjectID(ctx, *sess.ProjectID)
	}
	if err := s.repo.IncrementRunUsage(ctx, userID); err != nil {
		return nil, err
	}
	reply := "AI 运行时尚未接入，你的问题已记录；接入后会在这里回答。"
	var meta []byte
	if s.replier != nil {
		history, err := s.repo.ListMessagesBySession(ctx, sessionID)
		if err != nil {
			_ = s.repo.FinishRun(ctx, run.ID, "failed", err.Error())
			return nil, err
		}
		if len(history) > 20 {
			history = history[len(history)-20:]
		}
		answer, err := s.reply(ctx, history, onDelta)
		if err != nil {
			_ = s.repo.FinishRun(ctx, run.ID, "failed", err.Error())
			return nil, ErrUpstream
		}
		reply = answer
		run.Model = "py-agent"
		run.PromptVersion = "assistant-chat-v1"
	}
	if s.replier == nil {
		meta, _ = json.Marshal(map[string]any{"placeholder": true})
	}
	assistantMsg, err := s.repo.AddAssistantMessage(ctx, sessionID, run.ID, reply, meta)
	if err != nil {
		_ = s.repo.FinishRun(ctx, run.ID, "failed", err.Error())
		return nil, err
	}
	if err := s.repo.FinishRun(ctx, run.ID, "done", ""); err != nil {
		return nil, err
	}
	finished := assistantMsg.CreatedAt
	run.Status = "done"
	run.FinishedAt = &finished
	return &RunResult{Run: *run, Messages: []Message{*userMsg, *assistantMsg}}, nil
}
