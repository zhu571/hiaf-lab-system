package assistant

import (
	"strings"
	"testing"
)

func msg(id, role, content string) Message {
	return Message{ID: id, Role: role, Content: content}
}

func TestBuildHistoryWithoutSummaryKeepsLatest(t *testing.T) {
	var all []Message
	for i := 0; i < 20; i++ {
		all = append(all, msg(string(rune('a'+i)), "user", "m"))
	}
	history, summary := buildHistory(all, "", nil)
	if summary != "" {
		t.Fatalf("summary = %q, want empty", summary)
	}
	if len(history) != maxHistoryMessages {
		t.Fatalf("len(history) = %d, want %d", len(history), maxHistoryMessages)
	}
	if history[0].ID != "i" || history[len(history)-1].ID != "t" {
		t.Fatalf("history window = %s..%s", history[0].ID, history[len(history)-1].ID)
	}
}

func TestBuildHistoryFoldsSummarizedMessages(t *testing.T) {
	all := []Message{
		msg("m1", "user", "早期问题"),
		msg("m2", "assistant", "早期回答"),
		msg("m3", "user", "最近问题"),
	}
	upto := "m2"
	history, summary := buildHistory(all, " 前面的结论是 A。 ", &upto)
	if summary != "前面的结论是 A。" {
		t.Fatalf("summary = %q", summary)
	}
	if len(history) != 1 || history[0].ID != "m3" {
		t.Fatalf("history = %#v", history)
	}
}

func TestBuildHistoryUnknownUptoKeepsAll(t *testing.T) {
	all := []Message{msg("m1", "user", "a"), msg("m2", "user", "b")}
	upto := "missing"
	history, summary := buildHistory(all, "摘要", &upto)
	if summary != "摘要" {
		t.Fatalf("summary = %q", summary)
	}
	if len(history) != 2 {
		t.Fatalf("len(history) = %d, want 2", len(history))
	}
}

func TestBuildHistoryTruncatesLongSummary(t *testing.T) {
	long := strings.Repeat("摘", maxSummaryInjected+50)
	_, summary := buildHistory(nil, long, nil)
	if got := len([]rune(summary)); got != maxSummaryInjected {
		t.Fatalf("summary runes = %d, want %d", got, maxSummaryInjected)
	}
}
