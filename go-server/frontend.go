package main

import (
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"strings"

	"github.com/go-chi/chi/v5"
)

// mountFrontend 挂载 go:embed 的前端产物，并对非 /api 路径回退 index.html。
func mountFrontend(r chi.Router) {
	staticFS, err := fs.Sub(frontendFiles, "static")
	if err != nil {
		slog.Error("failed to mount embedded frontend", "error", err)
		os.Exit(1)
	}
	indexHTML, err := staticFS.Open("index.html")
	if err != nil {
		slog.Error("embedded frontend missing index.html", "error", err)
		os.Exit(1)
	}
	indexHTML.Close()

	// 每次部署 index-*.js / 懒加载 chunk 的内容哈希都会变化；已打开旧页面的浏览器仍会按旧哈希
	// 请求已不在新嵌入产物中的 /assets 文件。FRONTEND_ASSET_ARCHIVE_DIR 指向按次累积的历史
	// assets 目录（宿主机持久化，只读挂载），仅用于补全这些旧哈希静态资源；index.html 永远取
	// 当前嵌入版本，不回退旧 index。
	var legacyFS fs.FS
	if dir := strings.TrimSpace(os.Getenv("FRONTEND_ASSET_ARCHIVE_DIR")); dir != "" {
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			legacyFS = os.DirFS(dir)
			slog.Info("frontend legacy asset archive enabled", "dir", dir)
		} else {
			slog.Warn("frontend legacy asset archive unavailable", "dir", dir, "error", err)
		}
	}
	spa := spaHandler(staticFS, legacyFS)
	r.NotFound(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Don't serve frontend for API routes
		if len(r.URL.Path) >= 5 && r.URL.Path[:5] == "/api/" {
			http.NotFound(w, r)
			return
		}
		spa.ServeHTTP(w, r)
	}))
}
