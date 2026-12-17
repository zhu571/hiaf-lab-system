package main

import (
	"database/sql"

	"github.com/go-chi/chi/v5"
	"github.com/zhu571/hiaf-lab-system/go-server/assistant"
	"github.com/zhu571/hiaf-lab-system/go-server/auth"
	"github.com/zhu571/hiaf-lab-system/go-server/middleware"
)

// registerAssistantRoutes 注册多人助手私有会话/消息（项目共享会话后续开放）。
func registerAssistantRoutes(r chi.Router, db *sql.DB, assistantHandler *assistant.Handler) {
	// 仅供 py-agent 只读工具调用；ServiceToken 在全局中间件校验。
	r.Post("/api/v1/assistant/tools/search-sessions", assistantHandler.SearchSessionsTool)
	r.Post("/api/v1/assistant/tools/project-search", assistantHandler.SearchProjectTool)
	r.Post("/api/v1/assistant/tools/propose-log", assistantHandler.ProposeLogTool)
	r.Post("/api/v1/assistant/tools/my-todos", assistantHandler.MyTodosTool)
	// 公开只读分享链接（无需登录；token 无效/已撤销/已过期统一 404）。
	r.Get("/api/v1/assistant/shares/{token}", assistantHandler.GetPublicShare)
	// 管理员健康度汇总（只读，只统计 assistant_* 表）。
	r.Route("/api/v1/admin/assistant", func(r chi.Router) {
		r.Use(middleware.AuthRequired)
		r.Use(middleware.RequireRole(auth.RoleAdmin))
		r.Use(middleware.Audit(db))
		r.Get("/stats", assistantHandler.Stats)
		r.Get("/tool-calls", assistantHandler.AdminToolCalls)
		r.Get("/sessions/{id}", assistantHandler.AdminSessionDetail)
	})
	r.Route("/api/v1/assistant", func(r chi.Router) {
		r.Use(middleware.AuthRequired)
		r.Use(middleware.Audit(db))
		r.Get("/usage", assistantHandler.Usage)
		r.Route("/sessions", func(r chi.Router) {
			r.Get("/", assistantHandler.List)
			r.Group(func(r chi.Router) {
				r.Use(middleware.RequireIdempotencyKey(db))
				r.Post("/", assistantHandler.Create)
			})
			r.Route("/{id}", func(r chi.Router) {
				r.Get("/", assistantHandler.Get)
				r.Get("/messages", assistantHandler.Messages)
				r.Get("/export", assistantHandler.Export)
				r.Get("/tool-calls", assistantHandler.ToolCalls)
				r.Get("/shares", assistantHandler.ListShares)
				r.Get("/attachments", assistantHandler.ListAttachments)
				r.Route("/tool-calls/{toolID}", func(r chi.Router) {
					r.Use(middleware.RequireIdempotencyKey(db))
					r.Post("/approve", assistantHandler.ApproveToolCall)
					r.Post("/reject", assistantHandler.RejectToolCall)
				})
				r.Group(func(r chi.Router) {
					r.Use(middleware.RequireIdempotencyKey(db))
					r.Patch("/", assistantHandler.Update)
					r.Delete("/", assistantHandler.Archive)
					r.Post("/messages", assistantHandler.AddMessage)
					r.Post("/runs", assistantHandler.StartRun)
					r.Post("/runs/stream", assistantHandler.StartRunStream)
					r.Post("/runs/{runID}/cancel", assistantHandler.CancelRun)
					r.Post("/shares", assistantHandler.CreateShare)
					r.Post("/shares/{shareID}/revoke", assistantHandler.RevokeShare)
					r.Post("/attachments", assistantHandler.CreateAttachment)
					r.Delete("/attachments/{attachmentID}", assistantHandler.DeleteAttachment)
					r.Post("/summary", assistantHandler.Summarize)
				})
			})
		})
	})
}
