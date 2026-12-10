package assistant

import "context"

// ToolRecord 是只读业务工具返回给模型的紧凑记录。
type ToolRecord struct {
	Kind      string `json:"kind"`
	ID        string `json:"id"`
	Title     string `json:"title"`
	Snippet   string `json:"snippet"`
	Status    string `json:"status,omitempty"`
	CreatedAt string `json:"created_at,omitempty"`
}

// ProjectToolProvider 由 main 注入，使用各业务模块自己的查询/ACL。
type ProjectToolProvider interface {
	SearchProject(ctx context.Context, userID, projectID, query string, limit int) ([]ToolRecord, error)
}

// ToolWriter 由 main 注入；只有审批通过后才会被调用。
type ToolWriter interface {
	ExecuteLog(ctx context.Context, userID, projectID, content string) (string, error)
}
