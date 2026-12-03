package main

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"os"

	"github.com/zhu571/hiaf-lab-system/go-server/alert"
	"github.com/zhu571/hiaf-lab-system/go-server/auth"
	"github.com/zhu571/hiaf-lab-system/go-server/electrical"
	"github.com/zhu571/hiaf-lab-system/go-server/instruments"
	"github.com/zhu571/hiaf-lab-system/go-server/internal/config"
	"github.com/zhu571/hiaf-lab-system/go-server/sensors"
)

type monitoringWiring struct {
	sensorsHandler     *sensors.Handler
	instrumentsHandler *instruments.Handler
	electricalSvc      *electrical.Service
	electricalHandler  *electrical.Handler
	flowEnabled        bool
}

// buildMonitoring 构造传感器/仪器/电气服务与 handler。
func buildMonitoring(cfg *config.Config, db *sql.DB, alertSvc *alert.Service, authSvc *auth.Service) monitoringWiring {
	sensorsSvc, err := sensors.NewService()
	if err != nil {
		slog.Error("failed to create sensors service", "error", err)
		os.Exit(1)
	}
	instrumentsSvc, err := instruments.NewService()
	if err != nil {
		slog.Error("failed to create instruments service", "error", err)
		os.Exit(1)
	}
	e5063aWorker := instruments.NewInstrumentWorker(instruments.WorkerConfig{
		InstrumentID: "e5063a",
		Addr:         cfg.Instruments.E5063AAddr,
		Terminator:   "\n",
		Reporter:     alertSvc,
	})
	hiokiWorker := instruments.NewInstrumentWorker(instruments.WorkerConfig{
		InstrumentID: "hioki_im3536",
		Addr:         cfg.Instruments.HiokiIM3536Addr,
		Terminator:   "\r\n",
		Reporter:     alertSvc,
	})
	workers := map[string]*instruments.InstrumentWorker{
		"e5063a":       e5063aWorker,
		"hioki_im3536": hiokiWorker,
	}
	if addr := cfg.Instruments.Keysight33210AAddr; addr != "" {
		workers["keysight_33210a"] = instruments.NewInstrumentWorker(instruments.WorkerConfig{
			InstrumentID: "keysight_33210a", Addr: addr, Terminator: "\n", Reporter: alertSvc,
		})
	}
	for id, worker := range workers {
		if err := worker.Start(); err != nil {
			slog.Warn("instrument worker unavailable", "instrument_id", id, "error", err)
		}
	}
	instrumentsHandler := instruments.NewHandler(instrumentsSvc, db, workers)
	instrumentsHandler.SetAlertReporter(alertSvc)
	instrumentsHandler.SetFlowAuthorizer(func(_ context.Context, actorID, actingUserID, _ string) error {
		for _, userID := range []string{actorID, actingUserID} {
			user, err := authSvc.GetUser(userID)
			if err != nil || user == nil || user.Disabled || (user.Role != auth.RoleMaintainer && user.Role != auth.RoleAdmin) {
				return errors.New("instrument flow permission revoked")
			}
		}
		return nil
	})
	// M6 灰度止血开关（设计 §15）：INSTRUMENT_FLOW_ENABLED 默认关闭；
	// 关闭时不注册 flow 写端点、不启动 FlowRecovery；GET 进度与急停不受影响。
	flowEnabled := instruments.FlowEnabled()
	if !flowEnabled {
		slog.Info("instrument flows disabled (set INSTRUMENT_FLOW_ENABLED to enable)")
	}
	if flowEnabled {
		instrumentsHandler.StartFlowRecovery(context.Background())
	}
	electricalSvc, err := electrical.NewServiceFromEnv(db)
	if err != nil {
		slog.Error("failed to create electrical monitor service", "error", err)
		os.Exit(1)
	}
	return monitoringWiring{
		sensorsHandler:     sensors.NewHandler(sensorsSvc),
		instrumentsHandler: instrumentsHandler,
		electricalSvc:      electricalSvc,
		electricalHandler:  electrical.NewHandler(electricalSvc),
		flowEnabled:        flowEnabled,
	}
}
