-- 055: 多人助手只读分享链接（assistant 模块自有表）。
-- 只存 token 的 SHA-256 哈希；明文只在创建时返回一次。分享可过期、可撤销。
-- 跨模块只做 FK（sessions/users），不 join 业务表。

CREATE TABLE assistant_shares (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id  UUID NOT NULL REFERENCES assistant_sessions(id) ON DELETE CASCADE,
    created_by  UUID NOT NULL REFERENCES users(id),
    token_hash  TEXT NOT NULL UNIQUE,
    expires_at  TIMESTAMPTZ NOT NULL,
    revoked_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_assistant_shares_session ON assistant_shares(session_id, created_at DESC);
