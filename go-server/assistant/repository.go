package assistant

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Repository 只访问 assistant_* 表，不 join 其他模块业务表。
type Repository struct {
	db *sql.DB
}

func NewRepository(db *sql.DB) *Repository { return &Repository{db: db} }

// assistant_usage 的「每日」按实验室业务日（Asia/Shanghai，UTC+8，无夏令时）划分，
// 不依赖 PostgreSQL 会话时区/容器 TZ；否则日配额会在上海 08:00 而不是零点重置。
var usageBusinessLocation = time.FixedZone("Asia/Shanghai", 8*60*60)

func usageDateAt(now time.Time) string {
	return now.In(usageBusinessLocation).Format(time.DateOnly)
}

func (r *Repository) CreateSession(ctx context.Context, s *Session) error {
	return r.db.QueryRowContext(ctx,
		`INSERT INTO assistant_sessions (user_id, project_id, title)
		 VALUES ($1::uuid, NULLIF($2, '')::uuid, $3)
		 RETURNING id, user_id, project_id, title, status, summary, summary_upto, last_message_at, created_at, updated_at`,
		s.UserID, projectID(s.ProjectID), s.Title,
	).Scan(&s.ID, &s.UserID, &s.ProjectID, &s.Title, &s.Status, &s.Summary, &s.SummaryUpto,
		&s.LastMessageAt, &s.CreatedAt, &s.UpdatedAt)
}

func (r *Repository) ListSessions(ctx context.Context, userID, status string, limit int) ([]Session, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT id, user_id, project_id, title, status, summary, summary_upto, last_message_at, created_at, updated_at
		 FROM assistant_sessions
		 WHERE user_id = $1::uuid AND ($2 = '' OR status = $2)
		 ORDER BY COALESCE(last_message_at, created_at) DESC, id DESC
		 LIMIT $3`, userID, status, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Session
	for rows.Next() {
		var s Session
		if err := rows.Scan(&s.ID, &s.UserID, &s.ProjectID, &s.Title, &s.Status, &s.Summary, &s.SummaryUpto,
			&s.LastMessageAt, &s.CreatedAt, &s.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (r *Repository) GetSession(ctx context.Context, userID, id string) (*Session, error) {
	var s Session
	err := r.db.QueryRowContext(ctx,
		`SELECT id, user_id, project_id, title, status, summary, summary_upto, last_message_at, created_at, updated_at
		 FROM assistant_sessions WHERE id = $1::uuid AND user_id = $2::uuid`, id, userID,
	).Scan(&s.ID, &s.UserID, &s.ProjectID, &s.Title, &s.Status, &s.Summary, &s.SummaryUpto,
		&s.LastMessageAt, &s.CreatedAt, &s.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &s, nil
}

func (r *Repository) UpdateSession(ctx context.Context, userID, id string, title, status *string) (*Session, error) {
	var s Session
	err := r.db.QueryRowContext(ctx,
		`UPDATE assistant_sessions
		 SET title = COALESCE($3, title), status = COALESCE($4, status), updated_at = now()
		 WHERE id = $1::uuid AND user_id = $2::uuid
		 RETURNING id, user_id, project_id, title, status, summary, summary_upto, last_message_at, created_at, updated_at`,
		id, userID, title, status,
	).Scan(&s.ID, &s.UserID, &s.ProjectID, &s.Title, &s.Status, &s.Summary, &s.SummaryUpto,
		&s.LastMessageAt, &s.CreatedAt, &s.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &s, nil
}

func (r *Repository) ListVisibleSessions(ctx context.Context, userID, status, query string, limit, offset int) ([]Session, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT id, user_id, project_id, title, status, summary, summary_upto, last_message_at, created_at, updated_at
		 FROM assistant_sessions
		 WHERE (user_id = $1::uuid OR project_id IS NOT NULL)
		   AND ($2 = '' OR status = $2)
		   AND ($3 = '' OR title ILIKE '%' || $3 || '%' OR summary ILIKE '%' || $3 || '%')
		 ORDER BY COALESCE(last_message_at, created_at) DESC, id DESC
		 LIMIT $4 OFFSET $5`, userID, status, query, limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Session{}
	for rows.Next() {
		var s Session
		if err := rows.Scan(&s.ID, &s.UserID, &s.ProjectID, &s.Title, &s.Status, &s.Summary, &s.SummaryUpto,
			&s.LastMessageAt, &s.CreatedAt, &s.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (r *Repository) GetSessionAny(ctx context.Context, id string) (*Session, error) {
	var s Session
	err := r.db.QueryRowContext(ctx,
		`SELECT id, user_id, project_id, title, status, summary, summary_upto, last_message_at, created_at, updated_at
		 FROM assistant_sessions WHERE id = $1::uuid`, id,
	).Scan(&s.ID, &s.UserID, &s.ProjectID, &s.Title, &s.Status, &s.Summary, &s.SummaryUpto,
		&s.LastMessageAt, &s.CreatedAt, &s.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &s, nil
}

func (r *Repository) ListMessagesBySession(ctx context.Context, sessionID string) ([]Message, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT id, session_id, run_id, user_id, role, content, content_json, created_at
		 FROM assistant_messages WHERE session_id = $1::uuid ORDER BY created_at, id`, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Message{}
	for rows.Next() {
		var m Message
		var raw []byte
		if err := rows.Scan(&m.ID, &m.SessionID, &m.RunID, &m.UserID, &m.Role, &m.Content, &raw, &m.CreatedAt); err != nil {
			return nil, err
		}
		if len(raw) > 0 {
			_ = json.Unmarshal(raw, &m.ContentJSON)
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// ListMessagesPage 返回 beforeID 之前（不含该条）的最新 limit 条消息，按时间正序；
// hasMore 表示更早还有消息。beforeID 为空时从最新一条开始取。多取一条用于判断 hasMore。
func (r *Repository) ListMessagesPage(ctx context.Context, sessionID string, limit int, beforeID string) ([]Message, bool, error) {
	if limit <= 0 {
		return []Message{}, false, nil
	}
	rows, err := r.db.QueryContext(ctx,
		`SELECT id, session_id, run_id, user_id, role, content, content_json, created_at
		 FROM assistant_messages
		 WHERE session_id = $1::uuid
		   AND ($2::uuid IS NULL OR (created_at, id) < (
		         SELECT created_at, id FROM assistant_messages
		         WHERE session_id = $1::uuid AND id = $2::uuid))
		 ORDER BY created_at DESC, id DESC
		 LIMIT $3`, sessionID, nullableUUID(beforeID), limit+1)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	out := make([]Message, 0, limit+1)
	for rows.Next() {
		var m Message
		var raw []byte
		if err := rows.Scan(&m.ID, &m.SessionID, &m.RunID, &m.UserID, &m.Role, &m.Content, &raw, &m.CreatedAt); err != nil {
			return nil, false, err
		}
		if len(raw) > 0 {
			_ = json.Unmarshal(raw, &m.ContentJSON)
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	hasMore := len(out) > limit
	if hasMore {
		out = out[:limit]
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, hasMore, nil
}

func nullableUUID(value string) any {
	if strings.TrimSpace(value) == "" {
		return nil
	}
	return value
}

func (r *Repository) CreateRun(ctx context.Context, run *Run) error {
	return r.db.QueryRowContext(ctx,
		`INSERT INTO assistant_runs (session_id, user_id, status, model, prompt_version)
		 VALUES ($1::uuid, $2::uuid, 'running', $3, $4)
		 RETURNING id, session_id, user_id, status, model, prompt_version,
		           input_tokens, output_tokens, error, started_at, finished_at`,
		run.SessionID, run.UserID, run.Model, run.PromptVersion,
	).Scan(&run.ID, &run.SessionID, &run.UserID, &run.Status, &run.Model, &run.PromptVersion,
		&run.InputTokens, &run.OutputTokens, &run.Error, &run.StartedAt, &run.FinishedAt)
}

func (r *Repository) FinishRun(ctx context.Context, runID, status, errMsg string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE assistant_runs
		 SET status = $2, error = NULLIF($3, ''), finished_at = now()
		 WHERE id = $1::uuid`, runID, status, errMsg)
	return err
}

func (r *Repository) AddAssistantMessage(ctx context.Context, sessionID, runID, content string, contentJSON []byte) (*Message, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var m Message
	err = tx.QueryRowContext(ctx,
		`INSERT INTO assistant_messages (session_id, run_id, role, content, content_json)
		 VALUES ($1::uuid, $2::uuid, 'assistant', $3, $4)
		 RETURNING id, session_id, run_id, user_id, role, content, created_at`,
		sessionID, runID, content, contentJSON,
	).Scan(&m.ID, &m.SessionID, &m.RunID, &m.UserID, &m.Role, &m.Content, &m.CreatedAt)
	if err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE assistant_sessions SET last_message_at = now(), updated_at = now() WHERE id = $1::uuid`,
		sessionID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit assistant message: %w", err)
	}
	_ = json.Unmarshal(contentJSON, &m.ContentJSON)
	return &m, nil
}

func (r *Repository) AddUserMessageToSession(ctx context.Context, sessionID, userID, content string) (*Message, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var m Message
	err = tx.QueryRowContext(ctx,
		`INSERT INTO assistant_messages (session_id, user_id, role, content)
		 VALUES ($1::uuid, $2::uuid, 'user', $3)
		 RETURNING id, session_id, run_id, user_id, role, content, created_at`,
		sessionID, userID, content,
	).Scan(&m.ID, &m.SessionID, &m.RunID, &m.UserID, &m.Role, &m.Content, &m.CreatedAt)
	if err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE assistant_sessions
		 SET last_message_at = now(), updated_at = now(),
		     title = CASE WHEN title IN ('', $3) THEN $2 ELSE title END
		 WHERE id = $1::uuid`, sessionID, truncateTitle(content), defaultSessionTitle); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit message: %w", err)
	}
	return &m, nil
}

func (r *Repository) TodayUsage(ctx context.Context, userID string) (Usage, error) {
	date := usageDateAt(time.Now())
	var u Usage
	err := r.db.QueryRowContext(ctx,
		`SELECT usage_date::text, runs, input_tokens, output_tokens, tool_calls
		 FROM assistant_usage WHERE user_id = $1::uuid AND usage_date = $2::date`, userID, date,
	).Scan(&u.Date, &u.Runs, &u.InputTokens, &u.OutputTokens, &u.ToolCalls)
	if err == sql.ErrNoRows {
		return Usage{Date: date}, nil
	}
	if err != nil {
		return Usage{}, err
	}
	return u, nil
}

// Stats 汇总窗口内的会话/run/工具审批计数，只读 assistant_* 表。
func (r *Repository) Stats(ctx context.Context, since time.Time) (Stats, error) {
	var st Stats
	err := r.db.QueryRowContext(ctx, `
		SELECT
		  (SELECT COUNT(*) FROM assistant_sessions WHERE created_at >= $1),
		  (SELECT COUNT(*) FROM assistant_sessions WHERE status = 'active'),
		  (SELECT COUNT(*) FROM assistant_sessions WHERE project_id IS NOT NULL),
		  (SELECT COUNT(*) FROM assistant_runs WHERE started_at >= $1),
		  (SELECT COUNT(*) FROM assistant_runs WHERE started_at >= $1 AND status = 'failed'),
		  (SELECT COALESCE(AVG(EXTRACT(EPOCH FROM (finished_at - started_at)) * 1000), 0)::int
		     FROM assistant_runs WHERE started_at >= $1 AND finished_at IS NOT NULL),
		  (SELECT COUNT(*) FROM assistant_tool_calls WHERE status = 'pending_approval'),
		  (SELECT COUNT(*) FROM assistant_tool_calls WHERE created_at >= $1 AND status = 'approved'),
		  (SELECT COUNT(*) FROM assistant_tool_calls WHERE created_at >= $1 AND status = 'rejected'),
		  (SELECT COUNT(*) FROM assistant_tool_calls WHERE created_at >= $1 AND status = 'failed'),
		  (SELECT COUNT(*) FROM assistant_tool_calls WHERE created_at >= $1 AND status = 'expired'),
		  (SELECT COALESCE(SUM(input_tokens), 0) FROM assistant_runs WHERE started_at >= $1),
		  (SELECT COALESCE(SUM(output_tokens), 0) FROM assistant_runs WHERE started_at >= $1)`,
		since,
	).Scan(&st.Sessions, &st.ActiveSessions, &st.ProjectSessions, &st.Runs, &st.FailedRuns,
		&st.AvgRunDurationMS, &st.PendingToolCalls, &st.ApprovedToolCalls,
		&st.RejectedToolCalls, &st.FailedToolCalls, &st.ExpiredToolCalls,
		&st.InputTokens, &st.OutputTokens)
	return st, err
}

// ExpirePendingToolCalls 把创建早于 cutoff 的待审批工具置为 expired；不执行任何写操作。
func (r *Repository) ExpirePendingToolCalls(ctx context.Context, cutoff time.Time) (int64, error) {
	res, err := r.db.ExecContext(ctx,
		`UPDATE assistant_tool_calls SET status = 'expired'
		 WHERE status = 'pending_approval' AND created_at < $1`, cutoff)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (r *Repository) IncrementRunUsage(ctx context.Context, userID string) error {
	date := usageDateAt(time.Now())
	_, err := r.db.ExecContext(ctx,
		`INSERT INTO assistant_usage (user_id, usage_date, runs)
		 VALUES ($1::uuid, $2::date, 1)
		 ON CONFLICT (user_id, usage_date)
		 DO UPDATE SET runs = assistant_usage.runs + 1`, userID, date)
	return err
}

// UpdateRunTokens 回填一次 run 的 token 用量（input/output）。
func (r *Repository) UpdateRunTokens(ctx context.Context, runID string, inputTokens, outputTokens int64) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE assistant_runs SET input_tokens = $2, output_tokens = $3 WHERE id = $1::uuid`,
		runID, inputTokens, outputTokens)
	return err
}

// AddUsageTokens 累加用户当日 token 用量（与 runs 配额同表）。
func (r *Repository) AddUsageTokens(ctx context.Context, userID string, inputTokens, outputTokens int64) error {
	date := usageDateAt(time.Now())
	_, err := r.db.ExecContext(ctx,
		`INSERT INTO assistant_usage (user_id, usage_date, input_tokens, output_tokens)
		 VALUES ($1::uuid, $2::date, $3, $4)
		 ON CONFLICT (user_id, usage_date)
		 DO UPDATE SET input_tokens = assistant_usage.input_tokens + EXCLUDED.input_tokens,
		               output_tokens = assistant_usage.output_tokens + EXCLUDED.output_tokens`, userID, date, inputTokens, outputTokens)
	return err
}

func (r *Repository) UpdateSummary(ctx context.Context, id, summary, uptoMessageID string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE assistant_sessions
		 SET summary = $2, summary_upto = NULLIF($3, '')::uuid, updated_at = now()
		 WHERE id = $1::uuid`, id, summary, uptoMessageID)
	return err
}

func (r *Repository) RecordToolCall(ctx context.Context, runID, toolName string, params, result []byte, status string, durationMS int, requestID string) error {
	if len(params) == 0 {
		params = []byte("{}")
	}
	sum := sha256.Sum256(result)
	digest := hex.EncodeToString(sum[:])
	_, err := r.db.ExecContext(ctx,
		`INSERT INTO assistant_tool_calls
		   (run_id, seq, tool_name, params, result_digest, status, duration_ms, audit_request_id)
		 VALUES ($1::uuid,
		         (SELECT COALESCE(MAX(seq), 0) + 1 FROM assistant_tool_calls WHERE run_id = $1::uuid),
		         $2, $3::jsonb, $4, $5, $6, $7)`,
		runID, toolName, string(params), digest, status, durationMS, requestID)
	if err != nil {
		return err
	}
	return r.bumpToolCallUsage(ctx, runID)
}

// bumpToolCallUsage 累加该 run 所属用户当日 tool_calls 计数（assistant_usage）。
func (r *Repository) bumpToolCallUsage(ctx context.Context, runID string) error {
	date := usageDateAt(time.Now())
	_, err := r.db.ExecContext(ctx,
		`INSERT INTO assistant_usage (user_id, usage_date, tool_calls)
		 SELECT r.user_id, $2::date, 1 FROM assistant_runs r WHERE r.id = $1::uuid
		 ON CONFLICT (user_id, usage_date)
		 DO UPDATE SET tool_calls = assistant_usage.tool_calls + 1`, runID, date)
	return err
}

func (r *Repository) InsertPendingToolCall(ctx context.Context, runID, toolName, params string) (string, error) {
	var id string
	err := r.db.QueryRowContext(ctx,
		`INSERT INTO assistant_tool_calls
		   (run_id, seq, tool_name, params, status)
		 VALUES ($1::uuid,
		         (SELECT COALESCE(MAX(seq), 0) + 1 FROM assistant_tool_calls WHERE run_id = $1::uuid),
		         $2, $3::jsonb, 'pending_approval')
		 RETURNING id`,
		runID, toolName, params).Scan(&id)
	if err != nil {
		return "", err
	}
	if err := r.bumpToolCallUsage(ctx, runID); err != nil {
		return "", err
	}
	return id, nil
}

func (r *Repository) ListToolCallsBySession(ctx context.Context, sessionID string) ([]ToolCall, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT tc.id, tc.run_id, r.session_id, r.user_id, tc.seq, tc.tool_name, tc.params::text,
		        COALESCE(tc.result_digest, ''), tc.status, tc.duration_ms,
		        tc.audit_request_id, tc.created_at
		 FROM assistant_tool_calls tc
		 JOIN assistant_runs r ON r.id = tc.run_id
		 WHERE r.session_id = $1::uuid
		 ORDER BY tc.created_at DESC, tc.id DESC LIMIT 100`, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ToolCall{}
	for rows.Next() {
		var tc ToolCall
		if err := rows.Scan(&tc.ID, &tc.RunID, &tc.SessionID, &tc.UserID, &tc.Seq, &tc.ToolName, &tc.Params,
			&tc.ResultDigest, &tc.Status, &tc.DurationMS, &tc.AuditRequestID, &tc.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, tc)
	}
	return out, rows.Err()
}

func (r *Repository) GetToolCall(ctx context.Context, id, sessionID string) (*ToolCall, error) {
	var tc ToolCall
	err := r.db.QueryRowContext(ctx,
		`SELECT tc.id, tc.run_id, r.session_id, r.user_id, tc.seq, tc.tool_name, tc.params::text,
		        COALESCE(tc.result_digest, ''), tc.status, tc.duration_ms,
		        tc.audit_request_id, tc.created_at
		 FROM assistant_tool_calls tc
		 JOIN assistant_runs r ON r.id = tc.run_id
		 WHERE tc.id = $1::uuid AND r.session_id = $2::uuid`, id, sessionID).
		Scan(&tc.ID, &tc.RunID, &tc.SessionID, &tc.UserID, &tc.Seq, &tc.ToolName, &tc.Params,
			&tc.ResultDigest, &tc.Status, &tc.DurationMS, &tc.AuditRequestID, &tc.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &tc, nil
}

// ListAllToolCalls 管理员跨用户视图：窗口内全部工具调用（可按状态过滤），只读 assistant_* 表。
func (r *Repository) ListAllToolCalls(ctx context.Context, since time.Time, status string, limit, offset int) ([]ToolCall, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT tc.id, tc.run_id, r.session_id, r.user_id, tc.seq, tc.tool_name, tc.params::text,
		        COALESCE(tc.result_digest, ''), tc.status, tc.duration_ms,
		        tc.audit_request_id, tc.created_at
		 FROM assistant_tool_calls tc
		 JOIN assistant_runs r ON r.id = tc.run_id
		 WHERE tc.created_at >= $1 AND ($2 = '' OR tc.status = $2)
		 ORDER BY tc.created_at DESC, tc.id DESC LIMIT $3 OFFSET $4`, since, status, limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ToolCall{}
	for rows.Next() {
		var tc ToolCall
		if err := rows.Scan(&tc.ID, &tc.RunID, &tc.SessionID, &tc.UserID, &tc.Seq, &tc.ToolName, &tc.Params,
			&tc.ResultDigest, &tc.Status, &tc.DurationMS, &tc.AuditRequestID, &tc.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, tc)
	}
	return out, rows.Err()
}

func (r *Repository) SetToolCallStatus(ctx context.Context, id, status, resultDigest string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE assistant_tool_calls SET status = $2, result_digest = NULLIF($3, '') WHERE id = $1::uuid`,
		id, status, resultDigest)
	return err
}

func projectID(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func truncateTitle(content string) string {
	// 折叠换行/连续空白为单个空格，避免标题里出现控制符与断行；再按 40 字截断。
	runes := []rune(strings.Join(strings.Fields(content), " "))
	if len(runes) > 40 {
		runes = runes[:40]
	}
	return string(runes)
}

func (r *Repository) InsertShare(ctx context.Context, sessionID, createdBy, tokenHash string, expiresAt time.Time) (Share, error) {
	var sh Share
	err := r.db.QueryRowContext(ctx,
		`INSERT INTO assistant_shares (session_id, created_by, token_hash, expires_at)
		 VALUES ($1::uuid, $2::uuid, $3, $4)
		 RETURNING id, session_id, created_by, expires_at, revoked_at, created_at`,
		sessionID, createdBy, tokenHash, expiresAt,
	).Scan(&sh.ID, &sh.SessionID, &sh.CreatedBy, &sh.ExpiresAt, &sh.RevokedAt, &sh.CreatedAt)
	return sh, err
}

func (r *Repository) ListSharesBySession(ctx context.Context, sessionID string) ([]Share, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT id, session_id, created_by, expires_at, revoked_at, created_at
		 FROM assistant_shares WHERE session_id = $1::uuid ORDER BY created_at DESC, id DESC`, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Share{}
	for rows.Next() {
		var sh Share
		if err := rows.Scan(&sh.ID, &sh.SessionID, &sh.CreatedBy, &sh.ExpiresAt, &sh.RevokedAt, &sh.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, sh)
	}
	return out, rows.Err()
}

func (r *Repository) getShare(ctx context.Context, column, value string) (*Share, error) {
	var sh Share
	err := r.db.QueryRowContext(ctx,
		`SELECT id, session_id, created_by, expires_at, revoked_at, created_at
		 FROM assistant_shares WHERE `+column+` = $1::uuid`, value,
	).Scan(&sh.ID, &sh.SessionID, &sh.CreatedBy, &sh.ExpiresAt, &sh.RevokedAt, &sh.CreatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &sh, nil
}

func (r *Repository) GetShareByID(ctx context.Context, id string) (*Share, error) {
	return r.getShare(ctx, "id", id)
}

// GetShareByHash 按 token 哈希查分享；column 固定 token_hash（文本列，不用 UUID 转换）。
func (r *Repository) GetShareByHash(ctx context.Context, tokenHash string) (*Share, error) {
	var sh Share
	err := r.db.QueryRowContext(ctx,
		`SELECT id, session_id, created_by, expires_at, revoked_at, created_at
		 FROM assistant_shares WHERE token_hash = $1`, tokenHash,
	).Scan(&sh.ID, &sh.SessionID, &sh.CreatedBy, &sh.ExpiresAt, &sh.RevokedAt, &sh.CreatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &sh, nil
}

func (r *Repository) RevokeShare(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE assistant_shares SET revoked_at = now(), updated_at = now()
		 WHERE id = $1::uuid AND revoked_at IS NULL`, id)
	return err
}

func (r *Repository) InsertAttachment(ctx context.Context, sessionID, userID, filename, contentType string, sizeBytes int, content string) (Attachment, error) {
	var a Attachment
	err := r.db.QueryRowContext(ctx,
		`INSERT INTO assistant_attachments (session_id, user_id, filename, content_type, size_bytes, content)
		 VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6)
		 RETURNING id, session_id, user_id, filename, content_type, size_bytes, content, created_at`,
		sessionID, userID, filename, contentType, sizeBytes, content,
	).Scan(&a.ID, &a.SessionID, &a.UserID, &a.Filename, &a.ContentType, &a.SizeBytes, &a.Content, &a.CreatedAt)
	a.Content = ""
	return a, err
}

func (r *Repository) ListAttachmentsBySession(ctx context.Context, sessionID string) ([]Attachment, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT id, session_id, user_id, filename, content_type, size_bytes, content, created_at
		 FROM assistant_attachments WHERE session_id = $1::uuid ORDER BY created_at, id`, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Attachment{}
	for rows.Next() {
		var a Attachment
		if err := rows.Scan(&a.ID, &a.SessionID, &a.UserID, &a.Filename, &a.ContentType, &a.SizeBytes, &a.Content, &a.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (r *Repository) GetAttachment(ctx context.Context, id string) (*Attachment, error) {
	var a Attachment
	err := r.db.QueryRowContext(ctx,
		`SELECT id, session_id, user_id, filename, content_type, size_bytes, content, created_at
		 FROM assistant_attachments WHERE id = $1::uuid`, id,
	).Scan(&a.ID, &a.SessionID, &a.UserID, &a.Filename, &a.ContentType, &a.SizeBytes, &a.Content, &a.CreatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func (r *Repository) CountAttachmentsBySession(ctx context.Context, sessionID string) (int, error) {
	var n int
	err := r.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM assistant_attachments WHERE session_id = $1::uuid`, sessionID).Scan(&n)
	return n, err
}

func (r *Repository) DeleteAttachment(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM assistant_attachments WHERE id = $1::uuid`, id)
	return err
}
