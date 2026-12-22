package assistant

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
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

func TestHTTPReplierSendsSummaryAndFiltersRoles(t *testing.T) {
	var got chatRequest
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if err := json.Unmarshal(body, &got); err != nil {
			t.Errorf("decode body: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"answer":"好的"}`)
	}))
	defer srv.Close()

	ctx := WithUserID(context.Background(), "11111111-1111-1111-1111-111111111111")
	ctx = WithRunID(ctx, "22222222-2222-2222-2222-222222222222")
	ctx = WithSessionSummary(ctx, "早前讨论了烘烤参数")

	r := &httpReplier{client: srv.Client(), url: srv.URL}
	answer, err := r.Reply(ctx, []Message{
		{Role: "tool", Content: "should be dropped"},
		{Role: "user", Content: "继续"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if answer != "好的" {
		t.Fatalf("answer = %q", answer)
	}
	if got.SessionSummary != "早前讨论了烘烤参数" {
		t.Fatalf("session_summary = %q", got.SessionSummary)
	}
	if got.UserID != "11111111-1111-1111-1111-111111111111" || got.RunID != "22222222-2222-2222-2222-222222222222" {
		t.Fatalf("ids = %q / %q", got.UserID, got.RunID)
	}
	if len(got.Messages) != 1 || got.Messages[0].Role != "user" {
		t.Fatalf("messages = %#v", got.Messages)
	}
}

func TestHTTPReplierReplyStreamCapturesUsage(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"delta\":\"你\"}\n\n")
		fmt.Fprint(w, "event: usage\ndata: {\"input_tokens\":9,\"output_tokens\":2}\n\n")
		fmt.Fprint(w, "event: done\ndata: {}\n\n")
	}))
	defer srv.Close()

	sink := &TokenUsage{}
	ctx := WithUsageSink(context.Background(), sink)
	r := &httpReplier{client: srv.Client(), url: srv.URL}
	answer, err := r.ReplyStream(ctx, []Message{{Role: "user", Content: "hi"}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if answer != "你" {
		t.Fatalf("answer = %q", answer)
	}
	if sink.InputTokens != 9 || sink.OutputTokens != 2 {
		t.Fatalf("usage = %d/%d, want 9/2", sink.InputTokens, sink.OutputTokens)
	}
}

func TestHTTPReplierReplyStreamKeepsLatestProgressiveUsage(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"delta\":\"你\"}\n\n")
		fmt.Fprint(w, "event: usage\ndata: {\"input_tokens\":9,\"output_tokens\":1}\n\n")
		fmt.Fprint(w, "data: {\"delta\":\"好\"}\n\n")
		fmt.Fprint(w, "event: usage\ndata: {\"input_tokens\":9,\"output_tokens\":2}\n\n")
		fmt.Fprint(w, "event: done\ndata: {}\n\n")
	}))
	defer srv.Close()

	sink := &TokenUsage{}
	ctx := WithUsageSink(context.Background(), sink)
	r := &httpReplier{client: srv.Client(), url: srv.URL}
	answer, err := r.ReplyStream(ctx, []Message{{Role: "user", Content: "hi"}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if answer != "你好" {
		t.Fatalf("answer = %q", answer)
	}
	if sink.InputTokens != 9 || sink.OutputTokens != 2 {
		t.Fatalf("usage = %d/%d, want latest 9/2", sink.InputTokens, sink.OutputTokens)
	}
}

func TestHTTPReplierReplyCapturesUsage(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"answer":"好的","usage":{"input_tokens":5,"output_tokens":7}}`)
	}))
	defer srv.Close()

	sink := &TokenUsage{}
	ctx := WithUsageSink(context.Background(), sink)
	r := &httpReplier{client: srv.Client(), url: srv.URL}
	answer, err := r.Reply(ctx, []Message{{Role: "user", Content: "hi"}})
	if err != nil || answer != "好的" {
		t.Fatalf("answer = %q, err = %v", answer, err)
	}
	if sink.InputTokens != 5 || sink.OutputTokens != 7 {
		t.Fatalf("usage = %d/%d, want 5/7", sink.InputTokens, sink.OutputTokens)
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

func TestHTTPReplierReplyStreamKeepsUsageBeforeErrorEvent(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"delta\":\"你\"}\n\n")
		fmt.Fprint(w, "event: usage\ndata: {\"input_tokens\":9,\"output_tokens\":3}\n\n")
		fmt.Fprint(w, "event: error\ndata: {\"message\":\"assistant_reply_failed\"}\n\n")
	}))
	defer srv.Close()

	sink := &TokenUsage{}
	ctx := WithUsageSink(context.Background(), sink)
	r := &httpReplier{client: srv.Client(), url: srv.URL}
	var got []string
	_, err := r.ReplyStream(ctx, []Message{{Role: "user", Content: "hi"}}, func(delta string) error {
		got = append(got, delta)
		return nil
	})
	if err == nil {
		t.Fatal("expected upstream error")
	}
	if len(got) != 1 || got[0] != "你" {
		t.Fatalf("deltas = %v, want [你]", got)
	}
	if sink.InputTokens != 9 || sink.OutputTokens != 3 {
		t.Fatalf("usage = %d/%d, want 9/3 preserved before error event", sink.InputTokens, sink.OutputTokens)
	}
}

func TestHTTPReplierReplyStreamRejectsWhitespaceOnlyAnswer(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"delta\":\"   \"}\n\n")
		fmt.Fprint(w, "data: {\"delta\":\"\\n\\t\"}\n\n")
		fmt.Fprint(w, "event: done\ndata: {}\n\n")
	}))
	defer srv.Close()

	r := &httpReplier{client: srv.Client(), url: srv.URL}
	answer, err := r.ReplyStream(context.Background(), []Message{{Role: "user", Content: "hi"}}, nil)
	if err == nil || err.Error() != "empty assistant reply" {
		t.Fatalf("answer = %q, err = %v, want empty assistant reply", answer, err)
	}
}
