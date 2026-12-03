package main

import (
	"database/sql"
	"log/slog"
	"os"
	"time"

	"github.com/zhu571/hiaf-lab-system/go-server/experiences"
	"github.com/zhu571/hiaf-lab-system/go-server/internal/config"
	"github.com/zhu571/hiaf-lab-system/go-server/issues"
	"github.com/zhu571/hiaf-lab-system/go-server/logs"
	"github.com/zhu571/hiaf-lab-system/go-server/system"
	"github.com/zhu571/hiaf-lab-system/go-server/todos"
	"github.com/zhu571/hiaf-lab-system/go-server/weekly"
)

type tasksWiring struct {
	systemHandler *system.Handler
	loc           *time.Location
	todosSvc      *todos.Service
	todosHandler  *todos.Handler
	weeklySvc     *weekly.Service
	weeklyHandler *weekly.Handler
}

// buildTasks 构造系统更新、待办与周报模块。
func buildTasks(cfg *config.Config, db *sql.DB, logsRepo *logs.Repository, issuesRepo *issues.Repository, experiencesRepo *experiences.Repository) tasksWiring {
	systemHandler := system.NewHandler(system.NewService(cfg.App.RepoRoot))
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		slog.Error("failed to load Asia/Shanghai timezone", "error", err)
		os.Exit(1)
	}
	todosSvc := todos.NewService(
		todos.NewRepository(db),
		issuesRepo,
		todos.NewSnapshot(db),
		todos.NewDBPermChecker(db),
		todos.NewAuditWriter(db),
		todos.NewHTTPLLMPlanner(),
		todos.NewHTTPReportFetcher(cfg.App.SelfBaseURL),
		todos.NewNtfyCLIClient(todos.NewExecNtfyRunner()),
		todos.NewNtfyPublisher(),
		loc, time.Now,
	)
	weeklySvc := weekly.NewService(
		weeklyReportReaderBridge{repo: logsRepo},
		weeklyIssueStatsBridge{repo: issuesRepo},
		weeklyExperienceBridge{repo: experiencesRepo},
		weekly.NewHTTPLLMClient(),
		weeklyNotifier{},
		loc, time.Now,
	)
	return tasksWiring{
		systemHandler: systemHandler,
		loc:           loc,
		todosSvc:      todosSvc,
		todosHandler:  todos.NewHandler(todosSvc),
		weeklySvc:     weeklySvc,
		weeklyHandler: weekly.NewHandler(weeklySvc),
	}
}
