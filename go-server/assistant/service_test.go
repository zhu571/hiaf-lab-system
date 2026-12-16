package assistant

import (
	"context"
	"errors"
	"testing"
)

func TestCreateRejectsProjectSessionsUntilEnabled(t *testing.T) {
	svc := NewService(nil)
	_, err := svc.Create(context.Background(), "u1", CreateSessionRequest{ProjectID: "p1"})
	if !errors.Is(err, ErrProjectUnsupported) {
		t.Fatalf("err = %v", err)
	}
}

func TestCreateValidatesTitleLength(t *testing.T) {
	svc := NewService(nil)
	long := make([]rune, 201)
	for i := range long {
		long[i] = 'a'
	}
	_, err := svc.Create(context.Background(), "u1", CreateSessionRequest{Title: string(long)})
	if !errors.Is(err, ErrInvalid) {
		t.Fatalf("err = %v", err)
	}
}

func TestUpdateValidatesStatus(t *testing.T) {
	svc := NewService(nil)
	bad := "deleted"
	_, err := svc.Update(context.Background(), "u1", "s1", UpdateSessionRequest{Status: &bad})
	if !errors.Is(err, ErrInvalid) {
		t.Fatalf("err = %v", err)
	}
}

func TestAddMessageRejectsEmpty(t *testing.T) {
	svc := NewService(nil)
	_, err := svc.AddMessage(context.Background(), "u1", "s1", "   ")
	if !errors.Is(err, ErrInvalid) {
		t.Fatalf("err = %v", err)
	}
}

func TestStatsRequiresAdmin(t *testing.T) {
	svc := NewService(nil)
	for _, role := range []string{"member", "maintainer", ""} {
		if _, err := svc.Stats(context.Background(), role, 7); !errors.Is(err, ErrForbidden) {
			t.Fatalf("role %q err = %v, want ErrForbidden", role, err)
		}
	}
}

type fakeTodoProvider struct {
	gotDate  string
	gotLimit int
}

func (f *fakeTodoProvider) ListUserTodos(_ context.Context, _, date string, limit int) ([]ToolRecord, error) {
	f.gotDate, f.gotLimit = date, limit
	return []ToolRecord{{Kind: "todo", ID: "td1", Title: "检查真空泵", Status: "pending"}}, nil
}

func TestListMyTodosValidation(t *testing.T) {
	ctx := context.Background()
	svc := NewService(nil)
	uid := "11111111-1111-1111-1111-111111111111"

	// 未注入 provider → upstream 不可用。
	if _, err := svc.ListMyTodos(ctx, uid, "", 10); !errors.Is(err, ErrUpstream) {
		t.Fatalf("no provider err = %v, want ErrUpstream", err)
	}

	provider := &fakeTodoProvider{}
	svc.SetTodoProvider(provider)

	if _, err := svc.ListMyTodos(ctx, "u1", "", 10); !errors.Is(err, ErrInvalid) {
		t.Fatalf("short user id err = %v, want ErrInvalid", err)
	}
	if _, err := svc.ListMyTodos(ctx, uid, "2026/12/11", 10); !errors.Is(err, ErrInvalid) {
		t.Fatalf("bad date err = %v, want ErrInvalid", err)
	}

	items, err := svc.ListMyTodos(ctx, uid, "", 0)
	if err != nil || len(items) != 1 {
		t.Fatalf("items = %v, err = %v", items, err)
	}
	if provider.gotLimit != 10 || provider.gotDate != "" {
		t.Fatalf("provider got date=%q limit=%d", provider.gotDate, provider.gotLimit)
	}

	if _, err := svc.ListMyTodos(ctx, uid, "2026-12-11", 50); err != nil {
		t.Fatalf("valid date err = %v", err)
	}
	if provider.gotLimit != 10 || provider.gotDate != "2026-12-11" {
		t.Fatalf("provider got date=%q limit=%d", provider.gotDate, provider.gotLimit)
	}
}

func TestAllToolCallsValidation(t *testing.T) {
	svc := NewService(nil)
	ctx := context.Background()
	for _, role := range []string{"member", "maintainer", ""} {
		if _, err := svc.AllToolCalls(ctx, role, "", 7, 10); !errors.Is(err, ErrForbidden) {
			t.Fatalf("role %q err = %v, want ErrForbidden", role, err)
		}
	}
	if _, err := svc.AllToolCalls(ctx, "admin", "bogus", 7, 10); !errors.Is(err, ErrInvalid) {
		t.Fatalf("bad status err = %v, want ErrInvalid", err)
	}
}

func TestTruncateTitle(t *testing.T) {
	long := ""
	for i := 0; i < 50; i++ {
		long += "测"
	}
	if got := len([]rune(truncateTitle(long))); got != 40 {
		t.Fatalf("len = %d", got)
	}
}
