package main

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestSPAHandler(t *testing.T) {
	staticFS := fstest.MapFS{
		"index.html":    {Data: []byte("<main>app</main>")},
		"assets/app.js": {Data: []byte("export default 1")},
	}
	handler := spaHandler(fs.FS(staticFS))

	for _, tc := range []struct {
		path, contentType, body, cacheControl string
		status                                int
	}{
		{"/assets/app.js", "text/javascript", "export default 1", "public, max-age=31536000, immutable", http.StatusOK},
		{"/projects/one", "text/html", "<main>app</main>", "no-cache, no-store, must-revalidate", http.StatusOK},
		{"/assets/missing.js", "text/plain", "404 page not found", "no-store", http.StatusNotFound},
	} {
		t.Run(tc.path, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, tc.path, nil))
			if response.Code != tc.status || !strings.HasPrefix(response.Header().Get("Content-Type"), tc.contentType) || !strings.Contains(response.Body.String(), tc.body) {
				t.Fatalf("got status=%d content-type=%q body=%q", response.Code, response.Header().Get("Content-Type"), response.Body.String())
			}
			if got := response.Header().Get("Cache-Control"); got != tc.cacheControl {
				t.Fatalf("Cache-Control = %q, want %q", got, tc.cacheControl)
			}
		})
	}
}

func TestSPAHandlerLegacyAssetFallbackAndCacheHeaders(t *testing.T) {
	currentFS := fstest.MapFS{
		"index.html":    {Data: []byte("<main>new</main>")},
		"assets/app.js": {Data: []byte("new app")},
	}
	legacyFS := fstest.MapFS{
		"index.html":      {Data: []byte("<main>old</main>")},
		"assets/old.js":   {Data: []byte("old chunk")},
		"assets/old.css":  {Data: []byte("body{}")},
		"favicon-old.ico": {Data: []byte("ico")},
	}
	handler := spaHandler(fs.FS(currentFS), fs.FS(legacyFS))

	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/assets/old.js", nil))
	if response.Code != http.StatusOK || response.Body.String() != "old chunk" {
		t.Fatalf("legacy asset got status=%d body=%q", response.Code, response.Body.String())
	}
	if got := response.Header().Get("Cache-Control"); got != "public, max-age=31536000, immutable" {
		t.Fatalf("legacy asset Cache-Control = %q", got)
	}

	// 当前嵌入产物优先于旧归档。
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/assets/app.js", nil))
	if response.Code != http.StatusOK || response.Body.String() != "new app" {
		t.Fatalf("current asset got status=%d body=%q", response.Code, response.Body.String())
	}

	// 旧 index 绝不回退，SPA 路由必须返回当前 index 且不缓存。
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/projects/one", nil))
	if response.Code != http.StatusOK || response.Body.String() != "<main>new</main>" {
		t.Fatalf("spa fallback got status=%d body=%q", response.Code, response.Body.String())
	}
	if got := response.Header().Get("Cache-Control"); got != "no-cache, no-store, must-revalidate" {
		t.Fatalf("spa fallback Cache-Control = %q", got)
	}

	// 只允许 /assets/ 前缀回退旧归档；旧 favicon 或缺失资源仍 404。
	for _, p := range []string{"/favicon-old.ico", "/assets/missing.js"} {
		response = httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, p, nil))
		if response.Code != http.StatusNotFound {
			t.Fatalf("%s status=%d, want 404", p, response.Code)
		}
		if got := response.Header().Get("Cache-Control"); got != "no-store" {
			t.Fatalf("%s Cache-Control = %q, want no-store", p, got)
		}
	}
}
