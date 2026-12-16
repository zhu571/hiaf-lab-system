package main

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/zhu571/hiaf-lab-system/go-server/assistant"
	"github.com/zhu571/hiaf-lab-system/go-server/auth"
	"github.com/zhu571/hiaf-lab-system/go-server/experiences"
	"github.com/zhu571/hiaf-lab-system/go-server/issues"
	"github.com/zhu571/hiaf-lab-system/go-server/logs"
	"github.com/zhu571/hiaf-lab-system/go-server/middleware"
	"github.com/zhu571/hiaf-lab-system/go-server/runs"
	"github.com/zhu571/hiaf-lab-system/go-server/scans"
	"github.com/zhu571/hiaf-lab-system/go-server/todos"
)

// assistantToolProvider 用各模块自己的 service/ACL 做只读检索。
type assistantToolProvider struct {
	db          *sql.DB
	auth        *auth.Service
	logs        *logs.Service
	issues      *issues.Service
	experiences *experiences.Service
	scans       *scans.Service
	runs        *runs.Service
}

func (p assistantToolProvider) SearchProject(ctx context.Context, userID, projectID, query string, limit int) ([]assistant.ToolRecord, error) {
	ok, err := middleware.IsActiveProjectMember(p.db, projectID, userID)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, assistant.ErrForbidden
	}
	user, err := p.auth.GetUser(userID)
	if err != nil || user == nil {
		return nil, assistant.ErrForbidden
	}
	role := string(user.Role)
	query = strings.TrimSpace(query)
	var out []assistant.ToolRecord = []assistant.ToolRecord{}
	var firstErr error

	logsRes, err := p.logs.ListLogs(projectID, userID, role, logs.LogListParams{Keyword: query, Page: 1, PerPage: limit})
	if err != nil {
		firstErr = err
	} else {
		for _, item := range logsRes.Items {
			out = append(out, assistant.ToolRecord{
				Kind: "log", ID: item.ID, Title: item.Category,
				Snippet: truncate(item.Content, 240), Status: item.ContentStatus,
				CreatedAt: item.OccurredAt.Format(time.RFC3339),
			})
		}
	}

	issueRes, err := p.issues.List(projectID, userID, role, issues.IssueListParams{Search: query, Page: 1, PerPage: limit})
	if err != nil {
		if firstErr == nil {
			firstErr = err
		}
	} else {
		for _, item := range issueRes.Items {
			out = append(out, assistant.ToolRecord{
				Kind: "issue", ID: item.ID, Title: item.Title,
				Snippet: truncate(item.Description, 240), Status: item.Status,
				CreatedAt: item.OccurredAt.Format(time.RFC3339),
			})
		}
	}

	expRes, err := p.experiences.List(userID, role, experiences.ExperienceListParams{
		ProjectID: projectID, Status: "published", Keyword: query, Page: 1, PerPage: limit,
	})
	if err != nil {
		if firstErr == nil {
			firstErr = err
		}
	} else {
		for _, item := range expRes.Items {
			out = append(out, assistant.ToolRecord{
				Kind: "experience", ID: item.ID, Title: item.Title,
				Snippet: truncate(item.Content, 240), Status: item.Status,
				CreatedAt: item.CreatedAt.Format(time.RFC3339),
			})
		}
	}

	scanRes, err := p.scans.List(projectID, userID, role, scans.ListParams{Q: query, Page: 1, PerPage: limit})
	if err != nil {
		if firstErr == nil {
			firstErr = err
		}
	} else {
		for _, item := range scanRes.Items {
			out = append(out, assistant.ToolRecord{
				Kind: "scan", ID: item.ID, Title: item.Filename,
				Snippet:   truncate(strings.Join(item.Tags, ", "), 240),
				CreatedAt: item.CreatedAt.Format(time.RFC3339),
			})
		}
	}

	runRes, err := p.runs.List(projectID, userID, role, runs.RunListParams{Keyword: query, Page: 1, PerPage: limit})
	if err != nil {
		if firstErr == nil {
			firstErr = err
		}
	} else {
		for _, item := range runRes.Items {
			snippet := item.Description
			if item.Campaign != nil && *item.Campaign != "" {
				if snippet != "" {
					snippet = *item.Campaign + " · " + snippet
				} else {
					snippet = *item.Campaign
				}
			}
			out = append(out, assistant.ToolRecord{
				Kind: "run", ID: item.ID, Title: item.Name,
				Snippet: truncate(snippet, 240), Status: item.Status,
				CreatedAt: item.CreatedAt.Format(time.RFC3339),
			})
		}
	}

	if len(out) == 0 && firstErr != nil {
		return nil, fmt.Errorf("assistant project search: %w", firstErr)
	}
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func truncate(s string, n int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) <= n {
		return string(r)
	}
	return string(r[:n]) + "…"
}

// assistantTodoProvider 把 todos 模块的当日待办映射成助手的紧凑记录（只读）。
type assistantTodoProvider struct {
	todos *todos.Service
}

func (p assistantTodoProvider) ListUserTodos(ctx context.Context, userID, date string, limit int) ([]assistant.ToolRecord, error) {
	// todos.List 的 Status 词表是 open/done/cancelled/all（不是 pending），留空即默认 open。
	items, err := p.todos.List(userID, todos.ListParams{
		Date: date, Scope: todos.ScopeAll, Limit: limit,
	})
	if err != nil {
		return nil, fmt.Errorf("%w: %v", assistant.ErrUpstream, err)
	}
	out := make([]assistant.ToolRecord, 0, len(items))
	for _, item := range items {
		if len(out) >= limit {
			break
		}
		out = append(out, assistant.ToolRecord{
			Kind:      "todo",
			ID:        item.ID,
			Title:     item.Title,
			Snippet:   truncate(fmt.Sprintf("优先级 %s；负责人 %s", item.Priority, item.OwnerDisplayName), 240),
			Status:    item.Status,
			CreatedAt: item.CreatedAt.Format(time.RFC3339),
		})
	}
	return out, nil
}

// assistantToolWriter 执行审批通过的写工具（当前只有日志）。
type assistantToolWriter struct {
	auth *auth.Service
	logs *logs.Service
}

func (w assistantToolWriter) ExecuteLog(ctx context.Context, userID, projectID, content string) (string, error) {
	user, err := w.auth.GetUser(userID)
	if err != nil || user == nil {
		return "", assistant.ErrForbidden
	}
	log, err := w.logs.CreateLog(projectID, userID, string(user.Role), logs.CreateLogRequest{
		Category: logs.CategoryGeneral,
		Content:  content,
		Source:   logs.SourceManual,
	})
	if err != nil {
		return "", err
	}
	return log.ID, nil
}
