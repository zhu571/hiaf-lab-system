-- 056: 多人助手会话参考资料附件（仅文本，assistant 模块自有表）。
-- 用户上传文本文件作为会话上下文；文件正文随会话隔离，不进入分享公开快照。

CREATE TABLE assistant_attachments (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id   UUID NOT NULL REFERENCES assistant_sessions(id) ON DELETE CASCADE,
    user_id      UUID NOT NULL REFERENCES users(id),
    filename     VARCHAR(200) NOT NULL,
    content_type VARCHAR(100) NOT NULL DEFAULT '',
    size_bytes   INT NOT NULL DEFAULT 0,
    content      TEXT NOT NULL DEFAULT '',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_assistant_attachments_session ON assistant_attachments(session_id, created_at);
