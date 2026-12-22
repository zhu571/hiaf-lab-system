package main

import (
	"context"
	"embed"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path"
	"strings"
	"syscall"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/zhu571/hiaf-lab-system/go-server/alert"
	"github.com/zhu571/hiaf-lab-system/go-server/auth"
	"github.com/zhu571/hiaf-lab-system/go-server/experiences"
	"github.com/zhu571/hiaf-lab-system/go-server/internal/config"
	"github.com/zhu571/hiaf-lab-system/go-server/issues"
	mw "github.com/zhu571/hiaf-lab-system/go-server/middleware"
	"github.com/zhu571/hiaf-lab-system/go-server/notify"
)

//go:embed static
var frontendFiles embed.FS

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))

	cfg, err := config.Load()
	if err != nil {
		slog.Error("failed to load config", "error", err)
		os.Exit(1)
	}
	cfg.LogRedacted()

	db, jwtSecret, port := bootstrap(cfg)
	defer db.Close()

	// 告警中心模块（方案 2026-08-09_alert-center）：先于各接入点构造，
	// 经窄接口注入 middleware/auth/instruments/todos（模块间不跨模块直连）。
	alertRepo := alert.NewRepository(db)
	alertSvc := alert.NewService(alertRepo, alertNotifySender{}, db)
	alertSvc.SetClickURL(notify.WebURL + "/alerts")
	alertHandler := alert.NewHandler(alertSvc)
	// middleware 内的告警触发点（agent 缺 acting_user_id / SERVICE_TOKEN 校验失败）
	// 走注入器，避免 middleware → alert 的 import 环（先例：SetAgentQueueProvider）。
	mw.SetAlertReporter(func(ctx context.Context, level, source, title, detail string) error {
		_, err := alertSvc.Report(ctx, level, source, title, detail)
		return err
	})

	records := buildRecords(db, jwtSecret, alertSvc)
	authSvc := records.authSvc
	authHandler := records.authHandler
	projectsRepo := records.projectsRepo
	projectsHandler := records.projectsHandler
	issuesRepo := records.issuesRepo
	logsRepo := records.logsRepo
	logsSvc := records.logsSvc
	logsHandler := records.logsHandler
	translationSvc := records.translation
	core := buildCore(cfg, db)
	auditSvc := core.auditSvc
	auditHandler := core.auditHandler
	agentSvc := core.agentSvc
	agentHandler := core.agentHandler
	assistantSvc := core.assistantSvc
	assistantHandler := core.assistantHandler
	automationHandler := core.automationHandler
	askSvc := core.askSvc
	askHandler := core.askHandler
	issuesSvc := issues.NewService(issuesRepo, issues.ProjectAccessAdapter{DB: db, Repo: projectsRepo}, agentSvc)
	issuesHandler := issues.NewHandler(issuesSvc)
	experiencesRepo := experiences.NewRepository(db)
	experiencesSvc := experiences.NewService(experiencesRepo, experiences.ProjectAccessAdapter{Repo: projectsRepo}, agentSvc)
	// AI-2 经验候选提取：issue 数据源（issues 仓储）与 LLM client（py-agent）构造期注入。
	experiencesSvc.SetIssueSource(experienceIssueBridge{repo: issuesRepo})
	experiencesSvc.SetExtractor(experiences.NewHTTPExtractClient())
	experiencesHandler := experiences.NewHandler(experiencesSvc)
	lab := buildLab(cfg, db, projectsRepo, logsRepo)
	runsHandler := lab.runsHandler
	assemblyHandler := lab.assemblyHandler
	templatesHandler := lab.templatesHandler
	testDataHandler := lab.testDataHandler
	testDataCurveHandler := lab.testDataCurveHandler
	rfMatchingHandler := lab.rfMatchingHandler
	runsSvc := lab.runsSvc
	assemblySvc := lab.assemblySvc
	testDataSvc := lab.testDataSvc
	rfMatchingSvc := lab.rfMatchingSvc
	storage := buildStorage(cfg, db, projectsRepo, logsSvc, issuesSvc, assemblySvc, runsSvc, testDataSvc, rfMatchingSvc)
	scansHandler := storage.scansHandler
	attachmentsHandler := storage.attachmentsHandler
	assistantSvc.SetToolProvider(assistantToolProvider{
		db: db, auth: authSvc, logs: logsSvc, issues: issuesSvc,
		experiences: experiencesSvc, scans: storage.scansSvc, runs: runsSvc,
	})
	assistantSvc.SetToolWriter(assistantToolWriter{auth: authSvc, logs: logsSvc})
	assistantSvc.SetAlertReporter(func(title, detail string) error {
		_, err := alertSvc.Report(context.Background(), "info", "agent", title, detail)
		return err
	})
	assistantSvc.SetDailyRunLimit(cfg.Scheduler.AssistantDailyRunLimit)
	assistantSvc.SetRoleDailyRunLimit(auth.RoleAdmin, cfg.Scheduler.AssistantDailyRunLimitAdmin)
	assistantSvc.SetRoleDailyRunLimit(auth.RoleMaintainer, cfg.Scheduler.AssistantDailyRunLimitMaintainer)
	assistantSvc.SetRoleDailyRunLimit(auth.RoleMember, cfg.Scheduler.AssistantDailyRunLimitMember)
	assistantSvc.SetAutoSummary(cfg.Scheduler.AssistantAutoSummary, cfg.Scheduler.AssistantAutoSummaryMessages)
	agentSvc.SetExecutor(candidateExecutor{issues: issuesSvc, experiences: experiencesSvc})
	// trace 端点（C8）的三个只读注入：日报当前值（logs）、审计行（audit）、
	// 执行产物反查（issues/experiences）——agent 模块不跨模块读表。
	agentSvc.SetReportReader(reportReaderBridge{svc: logsSvc})
	agentSvc.SetAuditReader(auditReaderBridge{svc: auditSvc})
	agentSvc.SetResultResolver(resultResolverBridge{issues: issuesRepo, experiences: experiencesRepo})
	agentSvc.SetAlertReporter(func(title, detail string) error {
		_, err := alertSvc.Report(context.Background(), "warning", "agent", title, detail)
		return err
	})
	mon := buildMonitoring(cfg, db, alertSvc, authSvc)
	sensorsHandler := mon.sensorsHandler
	instrumentsHandler := mon.instrumentsHandler
	flowEnabled := mon.flowEnabled
	electricalSvc := mon.electricalSvc
	electricalHandler := mon.electricalHandler

	tasks := buildTasks(cfg, db, logsRepo, issuesRepo, experiencesRepo)
	systemHandler := tasks.systemHandler
	loc := tasks.loc
	todosSvc := tasks.todosSvc
	todosHandler := tasks.todosHandler
	weeklySvc := tasks.weeklySvc
	weeklyHandler := tasks.weeklyHandler
	// 待办只读桥接（list_my_todos）依赖 todos service，构造完 tasks 后才能注入。
	assistantSvc.SetTodoProvider(assistantTodoProvider{todos: todosSvc})

	r := chi.NewRouter()
	// 来源门必须先于 chi RealIP：RealIP 会改写 r.RemoteAddr，先取数才能拿到真实 TCP 对端。
	r.Use(mw.SourceGate())
	r.Use(middleware.RealIP)
	r.Use(mw.RequestID)
	if cfg.Features.Recoverer {
		r.Use(mw.Recoverer)
	}
	r.Use(mw.ServiceToken())
	r.Use(mw.CORS)
	r.Use(mw.CSRF)
	// 顺序约束：Metrics 在 RequestID 之后（request_id 已就绪）、RequestLogger 之前
	// （日志条目构造时 request_id 已注入 context，P2-1/P2-2）。
	r.Use(mw.Metrics)
	r.Use(middleware.RequestLogger(mw.SlogLogFormatter{}))

	registerCoreRoutes(r, db, authHandler)
	registerAutomationRoutes(r, db, automationHandler)
	registerSystemAdminRoutes(r, db, systemHandler)
	registerAuditRoutes(r, auditHandler)
	registerAgentRoutes(r, db, agentHandler)
	registerAssistantRoutes(r, db, assistantHandler)
	registerDailyReportRoutes(r, db, logsHandler)
	registerProjectRoutes(r, db, projectsHandler, issuesHandler, logsHandler, runsHandler,
		assemblyHandler, testDataHandler, testDataCurveHandler, rfMatchingHandler, scansHandler)
	registerScanRoutes(r, db, scansHandler)
	registerRunRoutes(r, db, runsHandler)
	registerAssemblyRoutes(r, db, assemblyHandler)
	registerStepTemplateRoutes(r, db, templatesHandler)
	registerTestDataRoutes(r, db, testDataHandler, testDataCurveHandler)
	registerRFMatchingRoutes(r, db, rfMatchingHandler)
	registerLogRoutes(r, db, logsHandler)
	registerIssueRoutes(r, db, issuesHandler)
	registerExperienceRoutes(r, db, experiencesHandler)
	registerWeeklyRoutes(r, db, weeklyHandler)
	registerAttachmentRoutes(r, db, attachmentsHandler)
	registerInstrumentRoutes(r, db, instrumentsHandler, flowEnabled)
	registerGasCellWSRoute(r, instrumentsHandler)
	registerMonitoringRoutes(r, db, sensorsHandler, electricalHandler)
	registerTodoRoutes(r, db, todosHandler)

	registerAskRoutes(r, db, askHandler)

	registerAlertRoutes(r, db, alertHandler)

	// Serve embedded frontend with SPA fallback
	mountFrontend(r)

	// 优雅关闭：SIGINT/SIGTERM → scheduler 不再起新批、在途批完成（≤30s），HTTP 10s 内排空。
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	startBackgroundTasks(backgroundDeps{
		ctx:         ctx,
		cfg:         cfg,
		db:          db,
		loc:         loc,
		translation: translationSvc,
		todos:       todosSvc,
		weekly:      weeklySvc,
		electrical:  electricalSvc,
		ask:         askSvc,
		audit:       auditSvc,
		alert:       alertSvc,
		agent:       agentSvc,
		assistant:   assistantSvc,
	})

	if err := runHTTPServer(ctx, r, cfg, port); err != nil {
		slog.Error("server exited", "error", err)
		os.Exit(1)
	}
}

// spaHandler serves the embedded frontend: existing files are served directly,
// missing file-like paths (with an extension, e.g. /assets/index-xxx.js) get a
// real 404 instead of the SPA fallback — falling back to index.html there makes
// the browser refuse text/html as JS/CSS and renders a blank page — and every
// other non-file path falls back to index.html for client-side routing.
func spaHandler(staticFS fs.FS, legacyAssets ...fs.FS) http.HandlerFunc {
	fileServer := http.FileServer(http.FS(staticFS))
	var legacyFS fs.FS
	if len(legacyAssets) > 0 {
		legacyFS = legacyAssets[0]
	}
	var legacyServer http.Handler
	if legacyFS != nil {
		legacyServer = http.FileServer(http.FS(legacyFS))
	}
	const (
		noCache     = "no-cache, no-store, must-revalidate"
		immutable   = "public, max-age=31536000, immutable"
		noStore     = "no-store"
		assetPrefix = "assets/"
	)
	return func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if name == "" || name == "." {
			name = "index.html"
		}
		if _, err := fs.Stat(staticFS, name); err == nil {
			if name == "index.html" {
				w.Header().Set("Cache-Control", noCache)
			} else if strings.HasPrefix(name, assetPrefix) {
				w.Header().Set("Cache-Control", immutable)
			}
			fileServer.ServeHTTP(w, r)
			return
		}
		if strings.Contains(path.Base(name), ".") {
			// 旧页面仍可能按旧哈希请求懒加载 chunk：仅对 /assets/ 下当前产物缺失的文件回退
			// 到宿主持久化历史归档；index/其它非哈希路径绝不回退旧版本。
			if legacyServer != nil && strings.HasPrefix(name, assetPrefix) {
				if _, err := fs.Stat(legacyFS, name); err == nil {
					w.Header().Set("Cache-Control", immutable)
					legacyServer.ServeHTTP(w, r)
					return
				}
			}
			// 缺失的哈希资源不得被浏览器缓存，避免归档恢复后旧标签页仍命中缓存 404。
			w.Header().Set("Cache-Control", noStore)
			http.NotFound(w, r)
			return
		}
		// SPA fallback: rewrite to index.html
		w.Header().Set("Cache-Control", noCache)
		r.URL.Path = "/"
		fileServer.ServeHTTP(w, r)
	}
}
