package assistant

import "time"

// Session 是 assistant_sessions 的对外模型（第一阶段只支持私有会话）。
type Session struct {
	ID        string  `json:"id"`
	UserID    string  `json:"user_id"`
	ProjectID *string `json:"project_id,omitempty"`
	Title     string  `json:"title"`
	Status    string  `json:"status"`
	Summary   string  `json:"summary"`
	// SummaryUpto 是摘要已覆盖到的最后一条消息 ID；之后的聊天会原样带进上下文。
	SummaryUpto   *string    `json:"summary_upto,omitempty"`
	LastMessageAt *time.Time `json:"last_message_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
}

// Message 是 assistant_messages 的对外模型。
type Message struct {
	ID          string         `json:"id"`
	SessionID   string         `json:"session_id"`
	RunID       *string        `json:"run_id,omitempty"`
	UserID      *string        `json:"user_id,omitempty"`
	Role        string         `json:"role"`
	Content     string         `json:"content"`
	ContentJSON map[string]any `json:"content_json,omitempty"`
	CreatedAt   time.Time      `json:"created_at"`
}

// MessagePage 是会话消息分页结果：items 始终按时间正序（旧→新），has_more 表示更早还有消息。
type MessagePage struct {
	Items   []Message `json:"items"`
	HasMore bool      `json:"has_more"`
}

type CreateSessionRequest struct {
	Title     string `json:"title"`
	ProjectID string `json:"project_id"`
}

type UpdateSessionRequest struct {
	Title  *string `json:"title"`
	Status *string `json:"status"`
}

type CreateMessageRequest struct {
	Content string `json:"content"`
}

// Run 是 assistant_runs 的对外模型（第一阶段只落占位回复，不调用 LLM）。
type Run struct {
	ID            string     `json:"id"`
	SessionID     string     `json:"session_id"`
	UserID        string     `json:"user_id"`
	Status        string     `json:"status"`
	Model         string     `json:"model"`
	PromptVersion string     `json:"prompt_version"`
	InputTokens   int        `json:"input_tokens"`
	OutputTokens  int        `json:"output_tokens"`
	Error         *string    `json:"error,omitempty"`
	StartedAt     time.Time  `json:"started_at"`
	FinishedAt    *time.Time `json:"finished_at,omitempty"`
}

type CreateRunRequest struct {
	Content string `json:"content"`
}

type RunResult struct {
	Run      Run       `json:"run"`
	Messages []Message `json:"messages"`
}

// Usage 是 assistant_usage 的当日用量。
// ToolCall 是 assistant_tool_calls 的一行（读写工具审计/审批）。
type ToolCall struct {
	ID             string `json:"id"`
	RunID          string `json:"run_id"`
	SessionID      string `json:"session_id,omitempty"`
	UserID         string `json:"user_id"`
	Seq            int    `json:"seq"`
	ToolName       string `json:"tool_name"`
	Params         string `json:"params"`
	ResultDigest   string `json:"result_digest,omitempty"`
	Status         string `json:"status"`
	DurationMS     int    `json:"duration_ms"`
	AuditRequestID string `json:"audit_request_id,omitempty"`
	CreatedAt      string `json:"created_at"`
}

type Usage struct {
	Date         string `json:"date"`
	Runs         int    `json:"runs"`
	InputTokens  int64  `json:"input_tokens"`
	OutputTokens int64  `json:"output_tokens"`
	ToolCalls    int    `json:"tool_calls"`
	RunLimit     int    `json:"run_limit"`
}

// Stats 是管理员视角的助手健康度/用量汇总（窗口内计数，只读）。
type Stats struct {
	WindowDays        int   `json:"window_days"`
	Sessions          int   `json:"sessions"`
	ActiveSessions    int   `json:"active_sessions"`
	ProjectSessions   int   `json:"project_sessions"`
	Runs              int   `json:"runs"`
	FailedRuns        int   `json:"failed_runs"`
	AvgRunDurationMS  int   `json:"avg_run_duration_ms"`
	PendingToolCalls  int   `json:"pending_tool_calls"`
	ApprovedToolCalls int   `json:"approved_tool_calls"`
	RejectedToolCalls int   `json:"rejected_tool_calls"`
	FailedToolCalls   int   `json:"failed_tool_calls"`
	ExpiredToolCalls  int   `json:"expired_tool_calls"`
	InputTokens       int64 `json:"input_tokens"`
	OutputTokens      int64 `json:"output_tokens"`
}

// Share 是 assistant_shares 的对外元数据（不含 token 明文）。
type Share struct {
	ID        string     `json:"id"`
	SessionID string     `json:"session_id"`
	CreatedBy string     `json:"created_by"`
	ExpiresAt time.Time  `json:"expires_at"`
	RevokedAt *time.Time `json:"revoked_at,omitempty"`
	CreatedAt time.Time  `json:"created_at"`
}

// CreateShareRequest 是创建只读分享链接的请求体；ExpiresInDays 缺省 7，范围 1..90。
type CreateShareRequest struct {
	ExpiresInDays int `json:"expires_in_days"`
}

// ShareCreated 仅创建时返回一次 token 明文（库里只存哈希）。
type ShareCreated struct {
	Share
	Token string `json:"token"`
}

// SharedMessage 是公开分享页可见的消息子集（仅 user/assistant）。
type SharedMessage struct {
	Role      string    `json:"role"`
	Content   string    `json:"content"`
	CreatedAt time.Time `json:"created_at"`
}

// SharedSession 是公开分享页的只读快照（无用户 ID、无工具调用明细）。
type SharedSession struct {
	Title     string          `json:"title"`
	Summary   string          `json:"summary"`
	CreatedAt time.Time       `json:"created_at"`
	ExpiresAt time.Time       `json:"expires_at"`
	Messages  []SharedMessage `json:"messages"`
}

// AdminSessionDetail 是管理员只读查看任意会话的详情（附件只含元数据、不含正文）。
type AdminSessionDetail struct {
	Session     Session      `json:"session"`
	Messages    []Message    `json:"messages"`
	Attachments []Attachment `json:"attachments"`
}

// Attachment 是会话参考资料附件（仅文本；Content 不对外返回，只用于模型上下文）。
type Attachment struct {
	ID          string    `json:"id"`
	SessionID   string    `json:"session_id"`
	UserID      string    `json:"user_id"`
	Filename    string    `json:"filename"`
	ContentType string    `json:"content_type"`
	SizeBytes   int       `json:"size_bytes"`
	Content     string    `json:"-"`
	CreatedAt   time.Time `json:"created_at"`
}

// CreateAttachmentRequest 是上传文本附件的请求体（JSON 传文本，前端读文件后提交）。
type CreateAttachmentRequest struct {
	Filename string `json:"filename"`
	Content  string `json:"content"`
}
