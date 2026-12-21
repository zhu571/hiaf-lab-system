-- 057: 回填历史真实 py-agent run 的 model/prompt_version。
-- 057 之前 startRun 仅内存赋值，数据库把真实运行也记为 placeholder/assistant-placeholder-v1。
-- 只回填可确认真实运行的记录：非 done（失败/取消等）、有 token 用量、或已有非 placeholder 的真实助手消息；
-- 真正的占位回复（content_json.placeholder=true 且 done/无 token）保持 placeholder 元数据。
UPDATE assistant_runs r
SET model = 'py-agent', prompt_version = 'assistant-chat-v1'
WHERE r.model = 'placeholder'
  AND r.prompt_version = 'assistant-placeholder-v1'
  AND (
    r.status <> 'done'
    OR r.input_tokens > 0
    OR r.output_tokens > 0
    OR EXISTS (
      SELECT 1 FROM assistant_messages m
      WHERE m.run_id = r.id
        AND m.role = 'assistant'
        AND COALESCE(m.content_json->>'placeholder', 'false') <> 'true'
    )
  );
