package main

import (
	"net/http"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/zhu571/hiaf-lab-system/go-server/agent"
	"github.com/zhu571/hiaf-lab-system/go-server/assistant"
	"github.com/zhu571/hiaf-lab-system/go-server/automation"
)

// TestRouteTable 保证 main.go 拆分后的路由注册没有漏组/漏关键路径。
// handler 使用 typed nil 指针：只注册不调用，不触发业务逻辑。
func TestRouteTable(t *testing.T) {
	r := chi.NewRouter()
	registerScanRoutes(r, nil, nil)
	registerRunRoutes(r, nil, nil)
	registerAssemblyRoutes(r, nil, nil)
	registerStepTemplateRoutes(r, nil, nil)
	registerTestDataRoutes(r, nil, nil, nil)
	registerRFMatchingRoutes(r, nil, nil)
	registerLogRoutes(r, nil, nil)
	registerIssueRoutes(r, nil, nil)
	registerExperienceRoutes(r, nil, nil)
	registerWeeklyRoutes(r, nil, nil)
	registerAttachmentRoutes(r, nil, nil)
	registerProjectRoutes(r, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
	registerDailyReportRoutes(r, nil, nil)
	registerInstrumentRoutes(r, nil, nil, true)
	registerGasCellWSRoute(r, nil)
	registerMonitoringRoutes(r, nil, nil, nil)
	registerTodoRoutes(r, nil, nil)
	registerAskRoutes(r, nil, nil)
	registerAlertRoutes(r, nil, nil)
	registerAutomationRoutes(r, nil, automation.NewHandler(nil))
	registerSystemAdminRoutes(r, nil, nil)
	registerAuditRoutes(r, nil)
	registerAgentRoutes(r, nil, (*agent.Handler)(nil))
	registerAssistantRoutes(r, nil, assistant.NewHandler((*assistant.Service)(nil)))

	type key struct{ method, pattern string }
	have := make(map[key]bool)
	_ = chi.Walk(r, func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		have[key{method, route}] = true
		return nil
	})
	must := []key{
		{"POST", "/api/v1/assistant/sessions/{id}/runs/stream"},
		{"POST", "/api/v1/assistant/sessions/{id}/runs/{runID}/cancel"},
		{"GET", "/api/v1/assistant/shares/{token}"},
		{"GET", "/api/v1/admin/assistant/sessions/{id}"},
		{"GET", "/api/v1/assistant/sessions/{id}/shares"},
		{"POST", "/api/v1/assistant/sessions/{id}/shares"},
		{"POST", "/api/v1/assistant/sessions/{id}/shares/{shareID}/revoke"},
		{"GET", "/api/v1/assistant/sessions/{id}/attachments"},
		{"POST", "/api/v1/assistant/sessions/{id}/attachments"},
		{"DELETE", "/api/v1/assistant/sessions/{id}/attachments/{attachmentID}"},
		{"POST", "/api/v1/assistant/sessions/{id}/summary"},
		{"GET", "/api/v1/assistant/sessions/{id}/export"},
		{"POST", "/api/v1/electrical/sources/{source}/enabled"},
		{"POST", "/api/v1/scans/ingest"},
		{"GET", "/api/v1/scans/{id}"},
		{"POST", "/api/v1/agent/tasks/claim"},
		{"GET", "/api/v1/projects/{id}/logs"},
		{"POST", "/api/v1/projects/{id}/scans"},
		{"POST", "/api/v1/weekly/summary"},
		{"GET", "/api/v1/instruments/"},
		{"POST", "/api/v1/ask/chat"},
	}
	for _, want := range must {
		if !have[want] {
			t.Errorf("missing route %s %s", want.method, want.pattern)
		}
	}
	if len(have) < 100 {
		t.Errorf("route count = %d, want >= 100", len(have))
	}
}
