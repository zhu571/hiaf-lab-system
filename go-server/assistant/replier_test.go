package assistant

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHTTPReplierReplyStream(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/assistant-reply/stream" {
			t.Errorf("path = %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"delta\":\"你\"}\n\n")
		fmt.Fprint(w, "data: {\"delta\":\"好\"}\n\n")
		fmt.Fprint(w, "event: done\ndata: {}\n\n")
	}))
	defer srv.Close()

	r := &httpReplier{client: srv.Client(), url: srv.URL + "/v1/assistant-reply"}
	var deltas []string
	answer, err := r.ReplyStream(context.Background(), []Message{{Role: "user", Content: "hi"}}, func(d string) error {
		deltas = append(deltas, d)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if answer != "你好" {
		t.Fatalf("answer = %q", answer)
	}
	if len(deltas) != 2 || deltas[0] != "你" || deltas[1] != "好" {
		t.Fatalf("deltas = %#v", deltas)
	}
}

func TestHTTPReplierReplyStreamErrorEvent(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "event: error\ndata: {\"message\":\"assistant_reply_failed\"}\n\n")
	}))
	defer srv.Close()

	r := &httpReplier{client: srv.Client(), url: srv.URL}
	if _, err := r.ReplyStream(context.Background(), []Message{{Role: "user", Content: "hi"}}, nil); err == nil {
		t.Fatal("expected error")
	}
}
