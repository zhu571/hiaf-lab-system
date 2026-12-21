package assistant

import (
	"testing"
	"time"
)

func TestUsageDateAtUsesShanghaiBusinessDay(t *testing.T) {
	cases := []struct {
		name string
		now  string
		want string
	}{
		{"before Shanghai midnight", "2026-12-20T15:59:59Z", "2026-12-20"},
		{"at Shanghai midnight", "2026-12-20T16:00:00Z", "2026-12-21"},
		{"nightly e2e utc evening", "2026-12-20T18:00:00Z", "2026-12-21"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			now, err := time.Parse(time.RFC3339, tc.now)
			if err != nil {
				t.Fatalf("parse time: %v", err)
			}
			if got := usageDateAt(now); got != tc.want {
				t.Fatalf("usageDateAt(%s) = %q, want %q", tc.now, got, tc.want)
			}
		})
	}
}
