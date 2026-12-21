<template>
  <div class="share-page">
    <StateBlock
      :loading="loading"
      :error="error && !notFound ? error : null"
      :error-text="t('assistant.shareViewFailed')"
      @retry="run"
    >
      <el-empty v-if="notFound" :description="t('assistant.shareNotFound')" />
      <template v-else-if="data">
        <header class="share-head">
          <h2>{{ data.title || t('assistant.untitled') }}</h2>
          <p class="share-meta">
            {{ t('assistant.shareViewMeta', { expires: formatDateTime(data.expires_at) }) }}
          </p>
        </header>
        <section v-if="data.summary" class="share-summary">
          <h3>{{ t('assistant.summaryLabel') }}</h3>
          <p>{{ data.summary }}</p>
        </section>
        <section class="share-messages">
          <article v-for="(m, i) in data.messages" :key="i" :class="['share-message', m.role]">
            <span class="share-role">
              {{ m.role === 'user' ? t('assistant.role.user') : t('assistant.role.assistant') }}
              <span class="share-time">· {{ formatDateTime(m.created_at) }}</span>
            </span>
            <MarkdownView v-if="m.role === 'assistant'" :source="m.content" />
            <p v-else class="share-text">{{ m.content }}</p>
          </article>
        </section>
        <p class="share-foot">{{ t('assistant.shareViewFoot') }}</p>
      </template>
    </StateBlock>
  </div>
</template>

<script setup lang="ts">
// ShareView：公开只读分享页（/share/:token，无需登录）。
// 只展示标题、摘要与 user/assistant 消息正文；不展示用户 ID、工具调用明细等内部信息。
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import StateBlock from '@/components/base/StateBlock.vue'
import MarkdownView from '@/components/business/MarkdownView.vue'
import { useAsyncData } from '@/composables/useAsyncData'
import { formatDateTime } from '@/utils/datetime'
import { getAssistantShare, type SharedAssistantSession } from '@/api/assistant'

const route = useRoute()
const { t } = useI18n()
const token = computed(() => String(route.params.token || ''))

const { data, loading, error, run } = useAsyncData<SharedAssistantSession>(
  () => getAssistantShare(token.value),
  { watch: [token] }
)
const notFound = computed(() => error.value?.kind === 'not_found')
</script>

<style scoped>
.share-page {
  margin: 0 auto;
  max-width: 860px;
  padding: var(--space-4);
}
.share-head h2 {
  margin: 0 0 var(--space-1);
}
.share-meta {
  color: var(--text-3);
  font-size: 13px;
  margin: 0 0 var(--space-3);
}
.share-summary {
  background: var(--surface-2);
  border-radius: var(--radius-sm);
  margin-bottom: var(--space-3);
  padding: var(--space-3);
}
.share-summary h3 {
  font-size: var(--fs-body-sm);
  margin: 0 0 var(--space-1);
}
.share-summary p {
  margin: 0;
  white-space: pre-wrap;
}
.share-messages {
  display: grid;
  gap: var(--space-3);
}
.share-message {
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: var(--space-3);
}
.share-role {
  color: var(--text-3);
  display: inline-block;
  font-size: 12px;
  margin-bottom: var(--space-1);
}
.share-text {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.share-foot {
  color: var(--text-3);
  font-size: 12px;
  margin-top: var(--space-3);
}
</style>
