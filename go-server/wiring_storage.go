package main

import (
	"database/sql"

	"github.com/zhu571/hiaf-lab-system/go-server/assembly"
	"github.com/zhu571/hiaf-lab-system/go-server/attachments"
	"github.com/zhu571/hiaf-lab-system/go-server/internal/config"
	"github.com/zhu571/hiaf-lab-system/go-server/issues"
	"github.com/zhu571/hiaf-lab-system/go-server/logs"
	"github.com/zhu571/hiaf-lab-system/go-server/projects"
	"github.com/zhu571/hiaf-lab-system/go-server/rfmatch"
	"github.com/zhu571/hiaf-lab-system/go-server/runs"
	"github.com/zhu571/hiaf-lab-system/go-server/scans"
	"github.com/zhu571/hiaf-lab-system/go-server/testdata"
)

type storageWiring struct {
	scansHandler       *scans.Handler
	attachmentsHandler *attachments.Handler
	scansSvc           *scans.Service
}

// buildStorage 构造扫描存档与附件模块。
func buildStorage(
	cfg *config.Config,
	db *sql.DB,
	projectsRepo *projects.Repository,
	logsSvc *logs.Service,
	issuesSvc *issues.Service,
	assemblySvc *assembly.Service,
	runsSvc *runs.Service,
	testDataSvc *testdata.Service,
	rfMatchingSvc *rfmatch.Service,
) storageWiring {
	scansSvc := scans.NewService(scans.NewRepository(db), scans.ProjectAccessAdapter{Repo: projectsRepo})
	scansSvc.SetStorage(scans.NewStorage(cfg.App.ScanStorageDir))
	scansSvc.SetDefaultMachine(cfg.App.ScanMachine)

	attachmentsSvc := attachments.NewService(attachments.NewRepository(db),
		attachmentPermissionBridge{
			db:       db,
			logs:     logsSvc,
			issues:   issuesSvc,
			assembly: assemblySvc,
			runs:     runsSvc,
			testdata: testDataSvc,
			rfmatch:  rfMatchingSvc,
			projects: projectsRepo,
		},
		cfg.App.AttachmentDir)
	return storageWiring{
		scansHandler:       scans.NewHandler(scansSvc),
		attachmentsHandler: attachments.NewHandler(attachmentsSvc),
		scansSvc:           scansSvc,
	}
}
