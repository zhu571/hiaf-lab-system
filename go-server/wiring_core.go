package main

import (
	"context"
	"database/sql"
	"log/slog"
	"time"

	"github.com/zhu571/hiaf-lab-system/go-server/agent"
	"github.com/zhu571/hiaf-lab-system/go-server/ask"
	"github.com/zhu571/hiaf-lab-system/go-server/assistant"
	"github.com/zhu571/hiaf-lab-system/go-server/audit"
	"github.com/zhu571/hiaf-lab-system/go-server/automation"
	"github.com/zhu571/hiaf-lab-system/go-server/common"
	"github.com/zhu571/hiaf-lab-system/go-server/internal/config"
	mw "github.com/zhu571/hiaf-lab-system/go-server/middleware"
)

type coreWiring struct {
	auditSvc          *audit.Service
	auditHandler      *audit.Handler
	agentSvc          *agent.Service
	agentHandler      *agent.Handler
	assistantSvc      *assistant.Service
	assistantHandler  *assistant.Handler
	automationHandler *automation.Handler
	askSvc            *ask.Service
	askHandler        *ask.Handler
}

// buildCore 构造 audit/agent/assistant/automation/ask 及其 handler。
func buildCore(cfg *config.Config, db *sql.DB) coreWiring {
	auditSvc := audit.NewService(db)
	agentSvc := agent.NewService(agent.NewRepository(db))
	// /metrics 的 lab_agent_queue_depth 数据源：经 provider 注入，middleware 不跨模块直读表。
	mw.SetAgentQueueProvider(func() float64 {
		n, err := agentSvc.QueueDepth(context.Background())
		if err != nil {
			slog.Warn("agent queue depth query failed", "error", err)
			return 0
		}
		return float64(n)
	})

	assistantSvc := assistant.NewService(assistant.NewRepository(db))
	assistantSvc.SetReplier(assistant.NewHTTPReplier())
	assistantSvc.SetProjectAccessChecker(assistantProjectAccess{db: db})
	assistantHandler := assistant.NewHandler(assistantSvc)
	// 公开只读分享链接无需登录：按来源 IP 限流（默认 120 次/分钟，ASSISTANT_SHARE_RATE_LIMIT 可调，
	// 0 = 关闭），防枚举/刷接口（DB 故障时 fail-open）。
	assistantHandler.SetShareRateLimiter(common.NewRateLimitStore(db, "assistant_share", cfg.Scheduler.AssistantShareRateLimit, time.Minute))

	askSvc := ask.NewService(ask.NewRepository(db), db)
	askSvc.AutoConfigure()
	askSvc.SetRateLimiter(common.NewRateLimitStore(db, "ask", 10, time.Minute))
	askSvc.StartupCheck(context.Background())

	automationSvc := automation.NewService(automation.NewRepository(db))
	return coreWiring{
		auditSvc:          auditSvc,
		auditHandler:      audit.NewHandler(auditSvc),
		agentSvc:          agentSvc,
		agentHandler:      agent.NewHandler(agentSvc),
		assistantSvc:      assistantSvc,
		assistantHandler:  assistantHandler,
		automationHandler: automation.NewHandler(automationSvc),
		askSvc:            askSvc,
		askHandler:        ask.NewHandler(askSvc),
	}
}
