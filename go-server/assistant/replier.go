package assistant

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Replier 是 assistant 的 LLM 窄接口；真实实现调 py-agent，测试可注入 fake。
type Replier interface {
	Reply(ctx context.Context, messages []Message) (string, error)
}

// StreamingReplier 可选：支持逐块回调的实现。
type StreamingReplier interface {
	Replier
	ReplyStream(ctx context.Context, messages []Message, onDelta func(string) error) (string, error)
}

type userIDKey struct{}

// WithUserID 把当前用户传给 py-agent，供只读工具按用户隔离。
func WithUserID(ctx context.Context, userID string) context.Context {
	return context.WithValue(ctx, userIDKey{}, userID)
}

func userIDFromContext(ctx context.Context) string {
	v, _ := ctx.Value(userIDKey{}).(string)
	return v
}

type projectIDKey struct{}
type runIDKey struct{}
type sessionSummaryKey struct{}
type usageSinkKey struct{}

// TokenUsage 是一次回复的 token 用量（由 py-agent 的 usage 事件/字段回传）。
type TokenUsage struct {
	InputTokens  int64
	OutputTokens int64
}

// WithUsageSink 注入一个可变用量槽；Replier 实现对 usage 回传时写入该槽。
// 用 context 传槽而不是改 Replier/StreamingReplier 签名，保持既有测试与调用方不变。
func WithUsageSink(ctx context.Context, sink *TokenUsage) context.Context {
	return context.WithValue(ctx, usageSinkKey{}, sink)
}

func usageSinkFromContext(ctx context.Context) *TokenUsage {
	v, _ := ctx.Value(usageSinkKey{}).(*TokenUsage)
	return v
}

func WithProjectID(ctx context.Context, projectID string) context.Context {
	return context.WithValue(ctx, projectIDKey{}, projectID)
}

func WithRunID(ctx context.Context, runID string) context.Context {
	return context.WithValue(ctx, runIDKey{}, runID)
}

// WithSessionSummary 把已折叠的历史摘要传给 py-agent，作为长上下文提示。
func WithSessionSummary(ctx context.Context, summary string) context.Context {
	return context.WithValue(ctx, sessionSummaryKey{}, summary)
}

func projectIDFromContext(ctx context.Context) string {
	v, _ := ctx.Value(projectIDKey{}).(string)
	return v
}

func runIDFromContext(ctx context.Context) string {
	v, _ := ctx.Value(runIDKey{}).(string)
	return v
}

func sessionSummaryFromContext(ctx context.Context) string {
	v, _ := ctx.Value(sessionSummaryKey{}).(string)
	return v
}

type chatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type chatRequest struct {
	UserID         string        `json:"user_id,omitempty"`
	ProjectID      string        `json:"project_id,omitempty"`
	RunID          string        `json:"run_id,omitempty"`
	SessionSummary string        `json:"session_summary,omitempty"`
	Messages       []chatMessage `json:"messages"`
}

// marshalChatRequest 组装 py-agent 请求体；只传 user/assistant 两种角色。
func marshalChatRequest(ctx context.Context, messages []Message) ([]byte, error) {
	req := chatRequest{
		UserID:         userIDFromContext(ctx),
		ProjectID:      projectIDFromContext(ctx),
		RunID:          runIDFromContext(ctx),
		SessionSummary: sessionSummaryFromContext(ctx),
	}
	for _, m := range messages {
		if m.Role != "user" && m.Role != "assistant" {
			continue
		}
		req.Messages = append(req.Messages, chatMessage{Role: m.Role, Content: m.Content})
	}
	return json.Marshal(req)
}

type httpReplier struct {
	client *http.Client
	url    string
	token  string
}

// NewHTTPReplier 读 PY_AGENT_INTERPRET_URL / PY_AGENT_INTERNAL_TOKEN_FILE；
// URL 未配置时返回 nil，Service 回退到占位回复。
func NewHTTPReplier() Replier {
	base := strings.TrimRight(os.Getenv("PY_AGENT_INTERPRET_URL"), "/")
	if base == "" {
		return nil
	}
	token := ""
	if path := os.Getenv("PY_AGENT_INTERNAL_TOKEN_FILE"); path != "" {
		if data, err := os.ReadFile(filepath.Clean(path)); err == nil {
			token = strings.TrimSpace(string(data))
		}
	}
	return &httpReplier{
		client: &http.Client{Timeout: 120 * time.Second},
		url:    base + "/v1/assistant-reply",
		token:  token,
	}
}

func (r *httpReplier) ReplyStream(ctx context.Context, messages []Message, onDelta func(string) error) (string, error) {
	body, err := marshalChatRequest(ctx, messages)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, r.url+"/stream", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	if r.token != "" {
		req.Header.Set("Authorization", "Bearer "+r.token)
	}
	resp, err := r.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("assistant stream request: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("assistant stream status %d", resp.StatusCode)
	}
	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	event := ""
	var out strings.Builder
	for scanner.Scan() {
		line := scanner.Text()
		switch {
		case strings.HasPrefix(line, "event: "):
			event = strings.TrimSpace(strings.TrimPrefix(line, "event: "))
		case strings.HasPrefix(line, "data: "):
			data := strings.TrimPrefix(line, "data: ")
			if event == "error" {
				return "", fmt.Errorf("assistant stream error")
			}
			if event == "done" {
				continue
			}
			if event == "usage" {
				var u struct {
					InputTokens  int64 `json:"input_tokens"`
					OutputTokens int64 `json:"output_tokens"`
				}
				if err := json.Unmarshal([]byte(data), &u); err == nil {
					if sink := usageSinkFromContext(ctx); sink != nil {
						sink.InputTokens = u.InputTokens
						sink.OutputTokens = u.OutputTokens
					}
				}
				continue
			}
			var chunk struct {
				Delta string `json:"delta"`
			}
			if err := json.Unmarshal([]byte(data), &chunk); err != nil {
				continue
			}
			if chunk.Delta == "" {
				continue
			}
			out.WriteString(chunk.Delta)
			if onDelta != nil {
				if err := onDelta(chunk.Delta); err != nil {
					return "", err
				}
			}
		case line == "":
			event = ""
		}
	}
	if err := scanner.Err(); err != nil {
		return "", fmt.Errorf("read assistant stream: %w", err)
	}
	if strings.TrimSpace(out.String()) == "" {
		return "", fmt.Errorf("empty assistant reply")
	}
	return out.String(), nil
}

func (r *httpReplier) Reply(ctx context.Context, messages []Message) (string, error) {
	body, err := marshalChatRequest(ctx, messages)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, r.url, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	if r.token != "" {
		req.Header.Set("Authorization", "Bearer "+r.token)
	}
	resp, err := r.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("assistant reply request: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("assistant reply status %d", resp.StatusCode)
	}
	var out struct {
		Answer string `json:"answer"`
		Usage  *struct {
			InputTokens  int64 `json:"input_tokens"`
			OutputTokens int64 `json:"output_tokens"`
		} `json:"usage"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return "", fmt.Errorf("decode assistant reply: %w", err)
	}
	if out.Usage != nil {
		if sink := usageSinkFromContext(ctx); sink != nil {
			sink.InputTokens = out.Usage.InputTokens
			sink.OutputTokens = out.Usage.OutputTokens
		}
	}
	if strings.TrimSpace(out.Answer) == "" {
		return "", fmt.Errorf("empty assistant reply")
	}
	return out.Answer, nil
}
