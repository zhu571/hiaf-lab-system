package system

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func writeHostRequest(t *testing.T, dir string, req HostRequest, key string) (reqPath, keyPath string) {
	t.Helper()
	req.Signature = SignHostRequest([]byte(key), req)
	data, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	reqPath = filepath.Join(dir, "req.json")
	if err := os.WriteFile(reqPath, data, 0o600); err != nil {
		t.Fatal(err)
	}
	keyPath = filepath.Join(dir, "key")
	if err := os.WriteFile(keyPath, []byte(key), 0o600); err != nil {
		t.Fatal(err)
	}
	return reqPath, keyPath
}

func TestLoadHostRequestVerifiesSignature(t *testing.T) {
	dir := t.TempDir()
	req := HostRequest{
		SessionID:   "sess_1",
		RepoRoot:    "/opt/lab",
		ComposeFile: "deploy/docker-compose.yml",
		ProjectName: "hiaf",
		Branch:      "main",
		Flags:       []string{"--force"},
		RequestedAt: "2026-12-03T10:00:00Z",
		Nonce:       "n1",
	}
	reqPath, keyPath := writeHostRequest(t, dir, req, "secret-key")
	loaded, err := LoadHostRequest(reqPath, keyPath)
	if err != nil {
		t.Fatal(err)
	}
	if loaded.SessionID != "sess_1" || loaded.Branch != "main" {
		t.Fatalf("unexpected request: %#v", loaded)
	}
}

func TestLoadHostRequestRejectsTamperedPayload(t *testing.T) {
	dir := t.TempDir()
	req := HostRequest{
		SessionID: "sess_1", RepoRoot: "/opt/lab", Branch: "main",
		RequestedAt: "2026-12-03T10:00:00Z", Nonce: "n1",
	}
	reqPath, keyPath := writeHostRequest(t, dir, req, "secret-key")
	data, err := os.ReadFile(reqPath)
	if err != nil {
		t.Fatal(err)
	}
	var tampered map[string]any
	if err := json.Unmarshal(data, &tampered); err != nil {
		t.Fatal(err)
	}
	tampered["branch"] = "attacker"
	data, _ = json.Marshal(tampered)
	if err := os.WriteFile(reqPath, data, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadHostRequest(reqPath, keyPath); err == nil {
		t.Fatal("expected signature mismatch")
	}
}

func TestLoadHostRequestRequiresFields(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "req.json")
	if err := os.WriteFile(path, []byte(`{"session_id":"s1"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadHostRequest(path, ""); err == nil {
		t.Fatal("expected missing repo_root error")
	}
}

func TestApplyHostRequestMapsFlagsAndPaths(t *testing.T) {
	dir := t.TempDir()
	req := HostRequest{
		SessionID:   "sess_2",
		RepoRoot:    dir,
		ComposeFile: "compose.yml",
		ProjectName: "lab",
		Branch:      "release",
		Flags:       []string{"--force", "--dry-run", "--no-rollback", "--unknown"},
		RequestedAt: "2026-12-03T10:00:00Z",
		Nonce:       "n2",
	}
	reqPath, keyPath := writeHostRequest(t, dir, req, "k")
	t.Setenv("UPDATE_REQUEST_KEY_FILE", keyPath)
	cfg := &UpdateConfig{}
	if err := ApplyHostRequest(cfg, reqPath); err != nil {
		t.Fatal(err)
	}
	if cfg.RepoRoot != dir || cfg.Branch != "release" || cfg.SessionID != "sess_2" {
		t.Fatalf("unexpected config: %#v", cfg)
	}
	if !cfg.Force || !cfg.DryRun || !cfg.NoRollback {
		t.Fatalf("flags not mapped: %#v", cfg)
	}
	wantLog := filepath.Join(dir, ".hermes", "updates", "lab-update-sess_2.log")
	if cfg.LogFile != wantLog {
		t.Fatalf("log = %q, want %q", cfg.LogFile, wantLog)
	}
	if cfg.DoneFile != filepath.Join(dir, ".hermes", "updates", "lab-update-sess_2.done") {
		t.Fatalf("done = %q", cfg.DoneFile)
	}
}
