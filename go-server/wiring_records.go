package main

import (
	"context"
	"database/sql"
	"log/slog"
	"time"

	"github.com/zhu571/hiaf-lab-system/go-server/alert"
	"github.com/zhu571/hiaf-lab-system/go-server/auth"
	"github.com/zhu571/hiaf-lab-system/go-server/common"
	"github.com/zhu571/hiaf-lab-system/go-server/issues"
	"github.com/zhu571/hiaf-lab-system/go-server/logs"
	mw "github.com/zhu571/hiaf-lab-system/go-server/middleware"
	"github.com/zhu571/hiaf-lab-system/go-server/projects"
	"github.com/zhu571/hiaf-lab-system/go-server/translations"
)

type recordsWiring struct {
	authSvc         *auth.Service
	authHandler     *auth.Handler
	projectsRepo    *projects.Repository
	projectsHandler *projects.Handler
	issuesRepo      *issues.Repository
	logsRepo        *logs.Repository
	logsSvc         *logs.Service
	logsHandler     *logs.Handler
	translation     *translations.Service
}

// buildRecords 构造 auth/projects/logs/translations 并对齐既有注入。
func buildRecords(db *sql.DB, jwtSecret string, alertSvc *alert.Service) recordsWiring {
	authRepo := auth.NewRepository(db)
	mw.TokenVersionValidator = func(userID string, version int) bool {
		user, err := authRepo.GetByID(userID)
		if err != nil || user == nil {
			return false
		}
		// disabled 用户的 access token 立即失效，即使 token_version 仍然匹配。
		return user.TokenVersion == version && !user.Disabled
	}
	authSvc := auth.NewService(authRepo, []byte(jwtSecret))
	authHandler := auth.NewHandler(authSvc)
	authHandler.SetAlertReporter(alertSvc)

	projectsRepo := projects.NewRepository(db)
	issuesRepo := issues.NewRepository(db)
	logsRepo := logs.NewRepository(db)
	projectsSvc := projects.NewService(projectsRepo, issuesRepo, logsRepo)
	logsSvc := logs.NewService(logsRepo, "Asia/Shanghai", logs.ProjectAccessAdapter{DB: db, Repo: projectsRepo})

	translationSvc := translations.NewService(translations.NewRepository(db))
	translationSvc.SetAuditWriter(func(ctx context.Context, action string, detail map[string]any) error {
		return mw.WriteSystemAudit(ctx, db, action, detail)
	})
	translationSvc.SetSourceReader(translationSourceReader{repo: logsRepo})
	translationSvc.AutoConfigure()
	logsSvc.SetTranslations(translationSvc)
	if err := logsSvc.AutoConfigure(); err != nil {
		slog.Warn("logs ai-parse autoconfigure failed", "error", err)
	}
	logsSvc.SetRateLimiter(common.NewRateLimitStore(db, "logs_ai_parse", 10, time.Minute))

	return recordsWiring{
		authSvc:         authSvc,
		authHandler:     authHandler,
		projectsRepo:    projectsRepo,
		projectsHandler: projects.NewHandler(projectsSvc),
		issuesRepo:      issuesRepo,
		logsRepo:        logsRepo,
		logsSvc:         logsSvc,
		logsHandler:     logs.NewHandler(logsSvc),
		translation:     translationSvc,
	}
}
