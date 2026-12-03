package main

import (
	"database/sql"
	"time"

	"github.com/zhu571/hiaf-lab-system/go-server/assembly"
	"github.com/zhu571/hiaf-lab-system/go-server/common"
	"github.com/zhu571/hiaf-lab-system/go-server/internal/config"
	"github.com/zhu571/hiaf-lab-system/go-server/logs"
	"github.com/zhu571/hiaf-lab-system/go-server/projects"
	"github.com/zhu571/hiaf-lab-system/go-server/rfmatch"
	"github.com/zhu571/hiaf-lab-system/go-server/runs"
	"github.com/zhu571/hiaf-lab-system/go-server/steptemplates"
	"github.com/zhu571/hiaf-lab-system/go-server/testdata"
)

type labWiring struct {
	runsHandler          *runs.Handler
	assemblyHandler      *assembly.Handler
	templatesHandler     *steptemplates.Handler
	testDataHandler      *testdata.Handler
	testDataCurveHandler *testdata.CurveHandler
	rfMatchingHandler    *rfmatch.Handler
	runsSvc              *runs.Service
	assemblySvc          *assembly.Service
	testDataSvc          *testdata.Service
	rfMatchingSvc        *rfmatch.Service
}

// buildLab 构造 runs/assembly/step-templates/test-data/rf-matching。
func buildLab(cfg *config.Config, db *sql.DB, projectsRepo *projects.Repository, logsRepo *logs.Repository) labWiring {
	runsSvc := runs.NewService(runs.NewRepository(db), runs.ProjectAccessAdapter{Repo: projectsRepo})
	assemblySvc := assembly.NewService(assembly.NewRepository(db), assembly.ProjectAccessAdapter{Repo: projectsRepo})

	templatesRepo := steptemplates.NewRepository(db)
	templatesSvc := steptemplates.NewService(templatesRepo, db)
	templatesSvc.AutoConfigure()
	templatesSvc.SetRateLimiter(common.NewRateLimitStore(db, "steptemplates", 10, time.Minute))
	assemblySvc.ConfigureTemplates(templateReaderBridge{repo: templatesRepo})
	runsSvc.ConfigureTemplates(runTemplateReaderBridge{repo: templatesRepo})
	runsSvc.ConfigureReports(runReportReaderBridge{repo: logsRepo})

	testDataSvc := testdata.NewService(testdata.NewRepository(db),
		testdata.ProjectAccessAdapter{Repo: projectsRepo},
		testdata.NewHTTPRunValidator(cfg.App.SelfBaseURL))
	rfMatchingSvc := rfmatch.NewService(rfmatch.NewRepository(db), rfmatch.ProjectAccessAdapter{Repo: projectsRepo})

	return labWiring{
		runsHandler:          runs.NewHandler(runsSvc),
		assemblyHandler:      assembly.NewHandler(assemblySvc),
		templatesHandler:     steptemplates.NewHandler(templatesSvc),
		testDataHandler:      testdata.NewHandler(testDataSvc),
		testDataCurveHandler: testdata.NewCurveHandler(testDataSvc),
		rfMatchingHandler:    rfmatch.NewHandler(rfMatchingSvc),
		runsSvc:              runsSvc,
		assemblySvc:          assemblySvc,
		testDataSvc:          testDataSvc,
		rfMatchingSvc:        rfMatchingSvc,
	}
}
