<template>
  <div class="assistant-page">
    <aside class="assistant-side">
      <div class="assistant-side-head">
        <h2>{{ t('assistant.title') }}</h2>
        <div class="assistant-side-actions">
          <el-select v-model="newProject" size="small" class="assistant-project-select">
            <el-option :label="t('assistant.privateSession')" value="" />
            <el-option
              v-for="p in projects"
              :key="p.id"
              :label="p.short_name || p.name"
              :value="p.id"
            />
          </el-select>
          <el-button size="small" type="primary" :loading="creating" @click="createSession">
            {{ t('assistant.new') }}
          </el-button>
        </div>
      </div>
      <div v-if="projectsLoadError" role="alert" class="assistant-inline-error assistant-projects-error">
        <span>{{ t('assistant.projectsLoadFailed') }}</span>
        <el-button link type="primary" size="small" @click="loadProjects">{{ t('common.retry') }}</el-button>
      </div>
      <el-input
        v-model="search"
        size="small"
        clearable
        class="assistant-search"
        :placeholder="t('assistant.search')"
        @keyup.enter="loadSessions"
        @clear="loadSessions"
      />
      <el-checkbox v-model="showArchived" class="assistant-archived-toggle" @change="loadSessions">
        {{ t('assistant.showArchived') }}
      </el-checkbox>
      <div v-if="usage" class="assistant-usage">
        {{ t('assistant.usage', { used: usage.runs, limit: usage.run_limit }) }}
        <span class="assistant-usage-tokens">
          {{ t('assistant.usageTokens', { input: usage.input_tokens, output: usage.output_tokens }) }}
        </span>
      </div>
      <div v-if="usageLoadError" role="alert" class="assistant-inline-error">
        <span>{{ t('assistant.usageLoadFailed') }}</span>
        <el-button link type="primary" size="small" @click="loadUsage">{{ t('common.retry') }}</el-button>
      </div>
      <div v-if="isAdmin && stats" class="assistant-stats">
        <div class="assistant-stats-title">{{ t('assistant.statsTitle', { days: stats.window_days }) }}</div>
        <div class="assistant-stats-row">
          <span>{{ t('assistant.statsSessions') }} {{ stats.sessions }}</span>
          <span>{{ t('assistant.statsRuns') }} {{ stats.runs }}</span>
          <span>{{ t('assistant.statsFailed') }} {{ stats.failed_runs }}</span>
        </div>
        <div class="assistant-stats-row">
          <span>{{ t('assistant.statsDuration') }} {{ stats.avg_run_duration_ms }}ms</span>
          <span :class="{ 'assistant-stats-warn': stats.pending_tool_calls > 0 }">
            {{ t('assistant.statsPending') }} {{ stats.pending_tool_calls }}
          </span>
          <span>{{ t('assistant.statsExpired') }} {{ stats.expired_tool_calls }}</span>
        </div>
        <div class="assistant-stats-row">
          <span>{{ t('assistant.statsTokens') }} {{ stats.input_tokens }}/{{ stats.output_tokens }}</span>
        </div>
      </div>
      <div v-if="isAdmin && statsLoadError" role="alert" class="assistant-inline-error">
        <span>{{ t('assistant.statsLoadFailed') }}</span>
        <el-button link type="primary" size="small" @click="loadStats">{{ t('common.retry') }}</el-button>
      </div>
      <div v-if="isAdmin" class="assistant-admin-actions">
        <el-button size="small" @click="openAdminCalls">{{ t('assistant.adminCalls') }}</el-button>
      </div>
      <div v-if="loadingSessions" v-loading="true" class="assistant-loading" />
      <el-empty
        v-else-if="sessionsLoadError && !sessions.length"
        :description="t('assistant.loadFailed')"
      >
        <el-button size="small" @click="loadSessions">{{ t('common.retry') }}</el-button>
      </el-empty>
      <el-empty v-else-if="!sessions.length" :description="t('assistant.emptySessions')" />
      <template v-else>
        <div v-if="sessionsLoadError" role="alert" class="assistant-inline-error assistant-sessions-error">
          <span>{{ t('assistant.loadFailed') }}</span>
          <el-button link type="primary" size="small" @click="loadSessions">{{ t('common.retry') }}</el-button>
        </div>
        <ul class="assistant-sessions">
          <li
            v-for="s in sessions"
            :key="s.id"
            :class="['assistant-session', { active: s.id === activeId }]"
            @click="selectSession(s.id)"
          >
            <span class="assistant-session-title">
              {{ s.title || t('assistant.untitled') }}
              <span v-if="s.project_id" class="assistant-shared">{{ t('assistant.shared') }}</span>
            </span>
            <span class="assistant-session-time">{{ s.last_message_at ? formatDateTime(s.last_message_at) : '' }}</span>
          </li>
        </ul>
      </template>
      <el-button
        v-if="hasMoreSessions"
        class="assistant-load-more"
        size="small"
        text
        :loading="loadingMoreSessions"
        @click="loadMoreSessions"
      >
        {{ t('assistant.loadMoreSessions') }}
      </el-button>
    </aside>

    <section class="assistant-main">
      <div v-if="!activeSession" class="assistant-placeholder">
        <el-empty :description="t('assistant.selectSession')" />
      </div>
      <template v-else>
        <header class="assistant-main-head">
          <strong>
            {{ activeSession.title || t('assistant.untitled') }}
            <span v-if="activeSession.project_id" class="assistant-shared">{{ t('assistant.shared') }}</span>
            <span v-if="activeSession.status === 'archived'" class="assistant-shared">{{ t('assistant.archived') }}</span>
          </strong>
          <div class="assistant-main-actions">
            <el-button
              v-if="activeSession.status !== 'archived'"
              size="small"
              @click="openShareDialog"
            >
              {{ t('assistant.share') }}
            </el-button>
            <el-button
              size="small"
              :loading="renamingCurrent"
              :disabled="renaming && !renamingCurrent"
              @click="renameActive"
            >
              {{ t('assistant.rename') }}
            </el-button>
            <el-button
              size="small"
              :loading="summarizingCurrent"
              :disabled="summarizing && !summarizingCurrent"
              @click="summarizeActive"
            >
              {{ t('assistant.summarize') }}
            </el-button>
            <el-button
              size="small"
              :loading="exportingCurrent"
              :disabled="exporting && !exportingCurrent"
              @click="exportActive"
            >
              {{ t('assistant.export') }}
            </el-button>
            <el-button
              v-if="activeSession.status === 'archived'"
              size="small"
              :loading="restoringCurrent"
              :disabled="restoring && !restoringCurrent"
              @click="restoreActive"
            >
              {{ t('assistant.restore') }}
            </el-button>
            <el-button
              v-else
              size="small"
              :loading="archivingCurrent"
              :disabled="archiving && !archivingCurrent"
              @click="archiveActive"
            >
              {{ t('assistant.archive') }}
            </el-button>
          </div>
        </header>
        <p v-if="activeSession.summary" class="assistant-summary">
          {{ t('assistant.summaryLabel') }}：{{ activeSession.summary }}
        </p>
        <div v-if="toolCallsLoadError" role="alert" class="assistant-inline-error">
          <span>{{ t('assistant.toolCallsLoadFailed') }}</span>
          <el-button link type="primary" size="small" @click="loadToolCalls">{{ t('common.retry') }}</el-button>
        </div>
        <div v-if="toolCalls.length" class="assistant-toolcalls">
          <strong>{{ t('assistant.toolCallsTitle') }}</strong>
          <div v-for="tc in toolCalls" :key="tc.id" class="assistant-toolcall">
            <span class="assistant-toolcall-name">{{ tc.tool_name }}</span>
            <span class="assistant-toolcall-params" :title="tc.params">{{ toolCallSummary(tc) }}</span>
            <span :class="['assistant-toolcall-status', tc.status]">{{ toolStatusLabel(tc.status) }}</span>
            <template v-if="canApprove && tc.status === 'pending_approval'">
              <el-button
                size="small"
                type="primary"
                :loading="toolActionId === tc.id && toolActionKind === 'approve'"
                :disabled="!!toolActionId"
                @click="approveTool(tc.id)"
              >
                {{ t('assistant.approve') }}
              </el-button>
              <el-button
                size="small"
                :loading="toolActionId === tc.id && toolActionKind === 'reject'"
                :disabled="!!toolActionId"
                @click="rejectTool(tc.id)"
              >
                {{ t('assistant.reject') }}
              </el-button>
            </template>
          </div>
        </div>
        <div v-if="loadingMessages" v-loading="true" class="assistant-messages-loading" />
        <el-empty
          v-else-if="messagesLoadError && !messages.length"
          :description="t('assistant.messagesFailed')"
        >
          <el-button size="small" type="primary" @click="loadMessages">{{ t('common.retry') }}</el-button>
        </el-empty>
        <el-empty v-else-if="!messages.length" :description="t('assistant.emptyMessages')" />
        <template v-else>
          <div v-if="messagesLoadError" role="alert" class="assistant-inline-error assistant-messages-error">
            <span>{{ t('assistant.messagesFailed') }}</span>
            <el-button link type="primary" size="small" @click="loadMessages">{{ t('common.retry') }}</el-button>
          </div>
          <div ref="messagesBox" class="assistant-messages">
          <div v-if="hasEarlierMessages" class="assistant-load-earlier">
            <el-button
              size="small"
              text
              :loading="loadingEarlierMessages"
              @click="loadEarlierMessages"
            >
              {{ t('assistant.loadEarlierMessages') }}
            </el-button>
          </div>
          <div v-for="m in messages" :key="m.id" :class="['assistant-message', m.role]">
            <div class="assistant-message-role">
              {{ messageAuthor(m) }}
              <span class="assistant-message-time">· {{ formatDateTime(m.created_at) }}</span>
            </div>
            <div class="assistant-message-content">{{ messageText(m) }}</div>
            <el-button
              v-if="m.id !== '__streaming__'"
              class="assistant-message-copy"
              link
              size="small"
              @click="copyMessage(m)"
            >
              {{ m.role === 'assistant' ? t('assistant.copyAnswer') : t('assistant.copyMessage') }}
            </el-button>
          </div>
          </div>
        </template>
        <div class="assistant-compose">
          <el-input
            v-model="draft"
            type="textarea"
            :rows="3"
            :disabled="activeSession.status === 'archived'"
            :placeholder="t('assistant.placeholder')"
            @keydown.ctrl.enter.prevent="sendMessage"
          />
          <div class="assistant-attachments">
            <el-button
              size="small"
              :loading="uploadingAttachmentCurrent"
              :disabled="activeSession.status === 'archived' || attachments.length >= attachmentMaxCount || uploadingAttachment || !!deletingAttachmentId"
              :title="t('assistant.attachmentTip')"
              @click="pickAttachment"
            >
              {{ t('assistant.attach') }}
            </el-button>
            <input
              ref="attachmentInput"
              class="assistant-attachment-input"
              type="file"
              multiple
              :accept="attachmentAccept"
              @change="onAttachmentFile"
            />
            <el-tag
              v-for="att in attachments"
              :key="att.id"
              size="small"
              :closable="!deletingAttachmentId && !uploadingAttachment"
              :title="att.filename"
              @close="removeAttachment(att)"
            >
              {{ att.filename }}
            </el-tag>
            <span v-if="attachmentsLoadError" role="alert" class="assistant-inline-error">
              {{ t('assistant.attachmentLoadFailed') }}
              <el-button link type="primary" size="small" @click="loadAttachments">{{ t('common.retry') }}</el-button>
            </span>
          </div>
          <div class="assistant-compose-actions">
            <span v-if="quotaExhausted" class="assistant-hint assistant-quota-exhausted">
              {{ t('assistant.quotaExhausted') }}
            </span>
            <span v-else class="assistant-hint">{{ t('assistant.runtimePending') }}</span>
            <el-button
              v-if="sendingCurrent"
              :loading="stopping"
              :disabled="!currentRunId || stopping"
              @click="stopGeneration"
            >
              {{ stopping ? t('assistant.stopping') : t('assistant.stop') }}
            </el-button>
            <el-button
              type="primary"
              :loading="sendingCurrent || quotaRevalidating"
              :disabled="
                activeSession.status === 'archived' ||
                !draft.trim() ||
                quotaExhausted ||
                sending ||
                quotaRevalidating ||
                composerAttachmentsBusy
              "
              @click="sendMessage"
            >
              {{ t('assistant.send') }}
            </el-button>
          </div>
        </div>
      </template>
    </section>
    <el-dialog v-model="callsDialog" :title="t('assistant.adminCallsTitle')" width="780px">
      <div class="assistant-calls-filters">
        <el-select v-model="callsStatus" size="small" @change="loadAdminCalls">
          <el-option :label="t('assistant.callsAllStatus')" value="" />
          <el-option :label="t('assistant.toolStatus.pending')" value="pending_approval" />
          <el-option :label="t('assistant.toolStatus.approved')" value="approved" />
          <el-option :label="t('assistant.toolStatus.rejected')" value="rejected" />
          <el-option :label="t('assistant.toolStatus.failed')" value="failed" />
          <el-option :label="t('assistant.toolStatus.expired')" value="expired" />
        </el-select>
        <el-select v-model="callsDays" size="small" @change="loadAdminCalls">
          <el-option :label="t('assistant.callsDays', { days: 7 })" :value="7" />
          <el-option :label="t('assistant.callsDays', { days: 30 })" :value="30" />
          <el-option :label="t('assistant.callsDays', { days: 90 })" :value="90" />
        </el-select>
      </div>
      <el-empty
        v-if="adminCallsLoadError && !adminCalls.length"
        :description="t('assistant.adminCallsFailed')"
      >
        <el-button size="small" @click="loadAdminCalls">{{ t('common.retry') }}</el-button>
      </el-empty>
      <el-table
        v-else
        v-loading="loadingCalls"
        :data="adminCalls"
        size="small"
        :empty-text="t('assistant.callsEmpty')"
      >
        <el-table-column type="expand">
          <template #default="{ row }">
            <div class="assistant-call-detail">
              <div><span class="assistant-call-label">{{ t('assistant.callDetailRun') }}</span><code>{{ row.run_id }}</code></div>
              <div><span class="assistant-call-label">{{ t('assistant.callDetailSession') }}</span><code>{{ row.session_id || '—' }}</code></div>
              <div><span class="assistant-call-label">{{ t('assistant.callDetailUser') }}</span><code>{{ row.user_id || '—' }}</code></div>
              <div><span class="assistant-call-label">{{ t('assistant.callDetailRequest') }}</span><code>{{ row.audit_request_id || '—' }}</code></div>
              <div><span class="assistant-call-label">{{ t('assistant.callDetailDigest') }}</span><code>{{ row.result_digest || '—' }}</code></div>
              <div><span class="assistant-call-label">{{ t('assistant.callDetailDuration') }}</span><code>{{ row.duration_ms }}ms</code></div>
              <div>
                <span class="assistant-call-label">{{ t('assistant.callDetailParams') }}</span>
                <pre class="assistant-call-params">{{ prettyParams(row.params) }}</pre>
              </div>
              <div class="assistant-call-detail-actions">
                <el-button
                  v-if="row.session_id"
                  size="small"
                  type="primary"
                  plain
                  @click="openAdminSession(row.session_id)"
                >
                  {{ t('assistant.adminViewSession') }}
                </el-button>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column :label="t('assistant.callsColTime')" width="170">
          <template #default="{ row }">{{ formatDateTime(row.created_at) }}</template>
        </el-table-column>
        <el-table-column :label="t('assistant.callsColStatus')" width="90">
          <template #default="{ row }">
            <span :class="['assistant-toolcall-status', row.status]">{{ toolStatusLabel(row.status) }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="tool_name" :label="t('assistant.callsColTool')" width="140" />
        <el-table-column :label="t('assistant.callsColUser')" width="90">
          <template #default="{ row }"><span :title="row.user_id">{{ shortId(row.user_id) }}</span></template>
        </el-table-column>
        <el-table-column :label="t('assistant.callsColSession')" width="90">
          <template #default="{ row }"><span :title="row.session_id">{{ shortId(row.session_id) }}</span></template>
        </el-table-column>
        <el-table-column :label="t('assistant.callsColParams')" min-width="160">
          <template #default="{ row }"><span :title="row.params">{{ toolCallSummary(row) }}</span></template>
        </el-table-column>
      </el-table>
      <el-button
        v-if="hasMoreCalls"
        class="assistant-load-more"
        size="small"
        text
        :loading="loadingMoreCalls"
        @click="loadMoreAdminCalls"
      >
        {{ t('assistant.loadMoreCalls') }}
      </el-button>
    </el-dialog>
    <el-dialog v-model="shareDialog" :title="t('assistant.shareTitle')" width="620px">
      <div class="assistant-share-create">
        <el-select v-model="shareDays" size="small">
          <el-option :label="t('assistant.shareDays1')" :value="1" />
          <el-option :label="t('assistant.shareDays7')" :value="7" />
          <el-option :label="t('assistant.shareDays30')" :value="30" />
        </el-select>
        <el-button
          type="primary"
          size="small"
          :loading="creatingShareCurrent"
          :disabled="creatingShare && !creatingShareCurrent"
          @click="createShare"
        >
          {{ t('assistant.shareCreate') }}
        </el-button>
      </div>
      <div v-if="createdShareUrl" class="assistant-share-link">
        <el-input :model-value="createdShareUrl" readonly size="small" />
        <el-button size="small" @click="copyShareUrl">{{ t('assistant.shareCopy') }}</el-button>
        <p class="assistant-share-hint">{{ t('assistant.shareLinkHint') }}</p>
      </div>
      <el-empty
        v-if="sharesLoadError && !shares.length"
        :description="t('assistant.shareLoadFailed')"
      >
        <el-button size="small" @click="loadShares">{{ t('common.retry') }}</el-button>
      </el-empty>
      <template v-else>
        <div v-if="sharesLoadError" role="alert" class="assistant-inline-error">
          <span>{{ t('assistant.shareLoadFailed') }}</span>
          <el-button link type="primary" size="small" @click="loadShares">{{ t('common.retry') }}</el-button>
        </div>
        <el-table
          v-loading="sharesLoading"
          :data="shares"
          size="small"
          :empty-text="t('assistant.shareEmpty')"
        >
        <el-table-column :label="t('assistant.shareColCreated')" width="170">
          <template #default="{ row }">{{ formatDateTime(row.created_at) }}</template>
        </el-table-column>
        <el-table-column :label="t('assistant.shareColExpires')" width="170">
          <template #default="{ row }">{{ formatDateTime(row.expires_at) }}</template>
        </el-table-column>
        <el-table-column :label="t('assistant.shareColStatus')" width="90">
          <template #default="{ row }">{{ shareStatusLabel(row) }}</template>
        </el-table-column>
        <el-table-column :label="t('assistant.shareColAction')" min-width="90">
          <template #default="{ row }">
            <el-button
              v-if="shareIsActive(row)"
              link
              type="danger"
              size="small"
              :loading="revokingShareId === row.id"
              :disabled="!!revokingShareId"
              @click="revokeShare(row)"
            >
              {{ t('assistant.shareRevoke') }}
            </el-button>
          </template>
        </el-table-column>
        </el-table>
      </template>
    </el-dialog>
    <el-dialog v-model="adminSessionDialog" :title="t('assistant.adminSessionTitle')" width="720px">
      <div v-loading="adminSessionLoading" class="assistant-admin-session">
        <template v-if="adminSessionDetail">
          <div class="assistant-admin-session-meta">
            <strong>{{ adminSessionDetail.session.title || t('assistant.untitled') }}</strong>
            <el-tag size="small" :type="adminSessionDetail.session.status === 'archived' ? 'info' : 'success'">
              {{ adminSessionDetail.session.status }}
            </el-tag>
            <div class="assistant-admin-session-owner">
              {{ t('assistant.adminSessionOwner') }}: <code>{{ adminSessionDetail.session.user_id }}</code>
            </div>
            <p v-if="adminSessionDetail.session.summary" class="assistant-admin-session-summary">
              {{ t('assistant.summaryLabel') }}: {{ adminSessionDetail.session.summary }}
            </p>
            <div v-if="adminSessionDetail.attachments.length" class="assistant-admin-session-atts">
              <span>{{ t('assistant.attach') }}:</span>
              <el-tag v-for="att in adminSessionDetail.attachments" :key="att.id" size="small">
                {{ att.filename }}
              </el-tag>
            </div>
          </div>
          <el-empty v-if="!adminSessionDetail.messages.length" :description="t('assistant.emptyMessages')" />
          <div v-else class="assistant-admin-session-messages">
            <div
              v-for="m in adminSessionDetail.messages"
              :key="m.id"
              :class="['assistant-admin-session-message', m.role]"
            >
              <span class="assistant-admin-session-role">
                {{ roleLabel(m.role) }}
                <span class="assistant-message-time">· {{ formatDateTime(m.created_at) }}</span>
              </span>
              <p class="assistant-admin-session-text">{{ m.content }}</p>
            </div>
          </div>
          <p class="assistant-admin-session-note">{{ t('assistant.adminSessionNote') }}</p>
        </template>
        <el-empty v-else-if="adminSessionLoadError" :description="t('assistant.adminSessionLoadFailed')">
          <el-button size="small" @click="openAdminSession(adminSessionTargetId)">{{ t('common.retry') }}</el-button>
        </el-empty>
      </div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  archiveAssistantSession,
  createAssistantSession,
  createAssistantShare,
  exportAssistantSession,
  listAssistantMessages,
  listAssistantSessions,
  listAssistantShares,
  revokeAssistantShare,
  type AssistantShare,
  createAssistantAttachment,
  deleteAssistantAttachment,
  listAssistantAttachments,
  type AssistantAttachment,
  getAssistantUsage,
  getAssistantStats,
  listAssistantToolCalls,
  listAdminAssistantToolCalls,
  getAdminAssistantSession,
  type AdminAssistantSessionDetail,
  approveAssistantToolCall,
  rejectAssistantToolCall,
  cancelAssistantRun,
  startAssistantRunStream,
  summarizeAssistantSession,
  updateAssistantSession,
  type AssistantMessage,
  type AssistantSession,
  type AssistantStats,
  type AssistantToolCall,
  type AssistantUsage
} from '@/api/assistant'
import { listProjects, type Project } from '@/api/projects'
import { showApiError } from '@/composables/useNotify'
import { isApiError } from '@/api/client'
import { useAuthStore } from '@/stores/auth'
import { consumeAssistantQuote, type AssistantQuote } from '@/utils/assistantQuote'
import { copyTextToClipboard } from '@/utils/clipboard'
import { formatDateTime } from '@/utils/datetime'

const { t } = useI18n()
const auth = useAuthStore()
const sessions = ref<AssistantSession[]>([])
const messages = ref<AssistantMessage[]>([])
const toolCalls = ref<AssistantToolCall[]>([])
const toolActionId = ref('')
const toolActionKind = ref<'approve' | 'reject' | ''>('')
const canApprove = computed(() => ['maintainer', 'admin'].includes(auth.user?.role ?? ''))
const isAdmin = computed(() => auth.user?.role === 'admin')
const projects = ref<Project[]>([])
const projectsLoadError = ref(false)
const usage = ref<AssistantUsage | null>(null)
const stats = ref<AssistantStats | null>(null)
const callsDialog = ref(false)
const callsStatus = ref('')
const callsDays = ref(7)
const loadingCalls = ref(false)
const adminCallsLoadError = ref(false)
const adminCalls = ref<AssistantToolCall[]>([])
const hasMoreCalls = ref(false)
const loadingMoreCalls = ref(false)
const hasMoreSessions = ref(false)
const loadingMoreSessions = ref(false)
const adminSessionDialog = ref(false)
const adminSessionLoading = ref(false)
const adminSessionDetail = ref<AdminAssistantSessionDetail | null>(null)
const adminSessionTargetId = ref('')
const adminSessionLoadError = ref(false)
const toolStatusKeys: Record<string, string> = {
  pending_approval: 'assistant.toolStatus.pending',
  approved: 'assistant.toolStatus.approved',
  rejected: 'assistant.toolStatus.rejected',
  failed: 'assistant.toolStatus.failed',
  expired: 'assistant.toolStatus.expired'
}
const activeId = ref('')
const newProject = ref('')
const search = ref('')
// 只有回车/清空触发的 loadSessions 才更新 appliedSearch；加载更多与 run 后刷新沿用已应用的搜索词，
// 避免用户键入但未提交的草稿搜索词与当前列表错配（offset/过滤条件不一致）
const appliedSearch = ref('')
const showArchived = ref(false)
const draft = ref('')
const loadingSessions = ref(false)
const loadingMessages = ref(false)
const messagesLoadError = ref(false)
const sessionsLoadError = ref(false)
const toolCallsLoadError = ref(false)
const attachmentsLoadError = ref(false)
const loadingEarlierMessages = ref(false)
const hasEarlierMessages = ref(false)
const creating = ref(false)
const sending = ref(false)
const streamingSessionId = ref('')
const currentRunId = ref('')
const stopping = ref(false)
const archiving = ref(false)
const archivingSessionId = ref('')
const restoring = ref(false)
const restoringSessionId = ref('')
const renaming = ref(false)
const renamingSessionId = ref('')
const exporting = ref(false)
const exportingSessionId = ref('')
const summarizing = ref(false)
const summarizingSessionId = ref('')
const shareDialog = ref(false)
const shares = ref<AssistantShare[]>([])
const sharesLoading = ref(false)
const sharesLoadError = ref(false)
const creatingShare = ref(false)
const creatingShareSessionId = ref('')
const revokingShareId = ref('')
const shareDays = ref(7)
const createdShareUrl = ref('')
const shareNow = ref(Date.now())
let shareClock: ReturnType<typeof setInterval> | undefined
const attachments = ref<AssistantAttachment[]>([])
const uploadingAttachment = ref(false)
const uploadingAttachmentSessionId = ref('')
const deletingAttachmentId = ref('')
const attachmentInput = ref<HTMLInputElement | null>(null)
const messagesBox = ref<HTMLElement | null>(null)
// 当前进行中的流式占位回答；独立于 messages，切换会话后回来仍能恢复未落库的增量
let streamingMessage: AssistantMessage | null = null

// 用户是否接近消息列表底部（容差 48px）；自动跟随只在接近底部时发生，上翻阅读历史时不打扰
function isMessagesNearBottom(): boolean {
  const box = messagesBox.value
  if (!box) return true
  return box.scrollHeight - box.scrollTop - box.clientHeight <= 48
}

async function scrollMessagesToBottom() {
  // messages 与 loadingMessages 在同一轮变化时，首轮 nextTick 可能先于实际 DOM patch 完成；
  // 紧接再做一次 nextTick，确保 messagesBox 已挂载且 scrollHeight 可读。
  await nextTick()
  await nextTick()
  const box = messagesBox.value
  if (box) box.scrollTop = box.scrollHeight
}

const activeSession = computed(() => sessions.value.find((s) => s.id === activeId.value))
// 上传中仅发起会话的「附件」按钮显示 loading；其它会话只是暂时禁用上传
const uploadingAttachmentCurrent = computed(
  () => uploadingAttachment.value && uploadingAttachmentSessionId.value === activeId.value
)
// 附件上传/删除的异步写未落定前不能发起 run，否则本轮可能看不到新附件或仍引用正在删除的附件
const composerAttachmentsBusy = computed(() => uploadingAttachment.value || !!deletingAttachmentId.value)
// 仅当流式运行属于当前查看的会话时，停止按钮/发送 loading 才归属于该会话
const sendingCurrent = computed(() => sending.value && streamingSessionId.value === activeId.value)
const archivingCurrent = computed(() => archiving.value && archivingSessionId.value === activeId.value)
const restoringCurrent = computed(() => restoring.value && restoringSessionId.value === activeId.value)
const renamingCurrent = computed(() => renaming.value && renamingSessionId.value === activeId.value)
const exportingCurrent = computed(() => exporting.value && exportingSessionId.value === activeId.value)
const summarizingCurrent = computed(() => summarizing.value && summarizingSessionId.value === activeId.value)
const creatingShareCurrent = computed(() => creatingShare.value && creatingShareSessionId.value === activeId.value)
const quotaExhausted = computed(() => {
  const limit = usage.value?.run_limit ?? 0
  return limit > 0 && (usage.value?.runs ?? 0) >= limit
})
const quotaRevalidating = ref(false)

function roleLabel(role: string) {
  if (role === 'assistant') return t('assistant.role.assistant')
  if (role === 'tool') return t('assistant.role.tool')
  return t('assistant.role.user')
}

function messageAuthor(m: AssistantMessage) {
  if (m.role === 'user' && m.user_id && m.user_id !== auth.user?.id) return t('assistant.role.member')
  return roleLabel(m.role)
}

function messageText(m: AssistantMessage) {
  return m.content_json?.placeholder ? t('assistant.runtimeReply') : m.content
}

function toolStatusLabel(status: string) {
  return t(toolStatusKeys[status] ?? 'assistant.toolStatus.unknown')
}

function toolCallSummary(tc: AssistantToolCall) {
  try {
    const parsed = JSON.parse(tc.params) as Record<string, unknown>
    const content = typeof parsed.content === 'string' ? parsed.content : ''
    if (content) return content.length > 60 ? `${content.slice(0, 60)}…` : content
  } catch {
    // 参数字符串不是 JSON 时直接显示原文
  }
  return tc.params.length > 60 ? `${tc.params.slice(0, 60)}…` : tc.params
}

function shortId(value?: string) {
  return value ? value.slice(0, 8) : '—'
}

// prettyParams：JSON 参数格式化展示，非 JSON 原样输出。
function prettyParams(raw: string) {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

function openAdminCalls() {
  callsDialog.value = true
  void loadAdminCalls()
}

let adminCallsSeq = 0
let adminCallsMoreSeq = 0

async function loadAdminCalls() {
  if (!isAdmin.value) return
  const seq = ++adminCallsSeq
  // 新一轮查询作废进行中的分页与加载态，避免旧筛选的结果/下一页追加到新列表
  adminCallsMoreSeq++
  loadingMoreCalls.value = false
  loadingCalls.value = true
  adminCallsLoadError.value = false
  hasMoreCalls.value = false
  try {
    const res = await listAdminAssistantToolCalls({
      days: callsDays.value,
      status: callsStatus.value,
      limit: 50,
      offset: 0
    })
    if (seq !== adminCallsSeq) return
    const items = res.items ?? []
    adminCalls.value = items
    hasMoreCalls.value = items.length === 50
  } catch (err) {
    if (seq !== adminCallsSeq) return
    adminCalls.value = []
    adminCallsLoadError.value = true
    hasMoreCalls.value = false
    showApiError(err, t('assistant.adminCallsFailed'))
  } finally {
    if (seq === adminCallsSeq) loadingCalls.value = false
  }
}

async function loadMoreAdminCalls() {
  if (!isAdmin.value || loadingCalls.value || loadingMoreCalls.value || !hasMoreCalls.value) return
  const seq = adminCallsSeq
  const moreSeq = ++adminCallsMoreSeq
  loadingMoreCalls.value = true
  try {
    const res = await listAdminAssistantToolCalls({
      days: callsDays.value,
      status: callsStatus.value,
      limit: 50,
      offset: adminCalls.value.length
    })
    if (seq !== adminCallsSeq || moreSeq !== adminCallsMoreSeq) return
    const items = res.items ?? []
    const known = new Set(adminCalls.value.map((c) => c.id))
    adminCalls.value = [...adminCalls.value, ...items.filter((c) => !known.has(c.id))]
    hasMoreCalls.value = items.length === 50
  } catch (err) {
    if (seq !== adminCallsSeq || moreSeq !== adminCallsMoreSeq) return
    showApiError(err, t('assistant.adminCallsFailed'))
  } finally {
    if (moreSeq === adminCallsMoreSeq) loadingMoreCalls.value = false
  }
}

const sessionPageSize = 50
// sessionListSeq 在开启新一轮列表查询（loadSessions / refresh）时递增；loadMore 捕获它以便新查询丢弃旧页。
let sessionListSeq = 0

async function loadSessions() {
  const seq = ++sessionListSeq
  const q = search.value.trim()
  appliedSearch.value = q
  loadingSessions.value = true
  sessionsLoadError.value = false
  // 新一轮查询开始时旧分页游标不再有效（刷新失败时也不应继续用旧列表 + 新查询条件加载更多）
  hasMoreSessions.value = false
  try {
    const res = await listAssistantSessions({
      status: showArchived.value ? 'archived' : 'active',
      q,
      limit: sessionPageSize,
      offset: 0
    })
    if (seq !== sessionListSeq) return
    const items = res.items ?? []
    sessions.value = items
    hasMoreSessions.value = items.length === sessionPageSize
    const searching = q !== ''
    const activeVisible = items.some((s) => s.id === activeId.value)
    // 搜索命中后来不及手动点击时，主区不应停留在「请选择会话」：当前会话不在结果中则选中首个命中
    if (items.length && (!activeId.value || (searching && !activeVisible))) {
      activeId.value = items[0].id
      messages.value = []
      messagesLoadError.value = false
      toolCalls.value = []
      attachments.value = []
    }
  } catch (err) {
    if (seq !== sessionListSeq) return
    sessionsLoadError.value = true
    showApiError(err, t('assistant.loadFailed'))
  } finally {
    if (seq === sessionListSeq) loadingSessions.value = false
  }
  // 消息单独加载：会话列表不再等消息接口，避免消息慢时整个列表一直转圈
  if (activeId.value) void loadMessages()
}

async function loadMoreSessions() {
  if (loadingSessions.value || loadingMoreSessions.value || !hasMoreSessions.value) return
  const seq = sessionListSeq
  loadingMoreSessions.value = true
  try {
    const res = await listAssistantSessions({
      status: showArchived.value ? 'archived' : 'active',
      q: appliedSearch.value,
      limit: sessionPageSize,
      offset: sessions.value.length
    })
    if (seq !== sessionListSeq) return
    const items = res.items ?? []
    const known = new Set(sessions.value.map((s) => s.id))
    sessions.value = [...sessions.value, ...items.filter((s) => !known.has(s.id))]
    hasMoreSessions.value = items.length === sessionPageSize
  } catch (err) {
    if (seq !== sessionListSeq) return
    showApiError(err, t('assistant.loadFailed'))
  } finally {
    loadingMoreSessions.value = false
  }
}

// refreshSessionsAfterRun：run 成功后刷新会话列表（服务端可能刚用首条消息自动命名会话），不重载消息。
// 已加载多页时按当前已加载条数重新拉取，避免把用户已展开的列表截断回第一页；期间若 loadMore
// 追加了页，则动态提高目标条数。用户开启新一轮 loadSessions 或更新的刷新时本次结果作废。
async function refreshSessionsAfterRun() {
  const querySeq = ++sessionListSeq
  const status = showArchived.value ? 'archived' : 'active'
  const q = appliedSearch.value
  const previousHasMore = hasMoreSessions.value
  let targetCount = Math.max(sessionPageSize, sessions.value.length)
  const collected: AssistantSession[] = []
  try {
    let offset = 0
    let exhausted = false
    while (true) {
      targetCount = Math.max(targetCount, sessions.value.length)
      if (collected.length >= targetCount) break
      const limit = Math.min(100, targetCount - collected.length)
      const res = await listAssistantSessions({ status, q, limit, offset })
      if (querySeq !== sessionListSeq) return
      const items = res.items ?? []
      collected.push(...items)
      offset += items.length
      if (items.length < limit) {
        exhausted = true
        break
      }
    }
    if (querySeq !== sessionListSeq) return
    sessions.value = collected
    hasMoreSessions.value = exhausted ? false : previousHasMore
  } catch {
    // 标题刷新失败不影响本轮回复展示
  }
}

let messageRequestSeq = 0
const messagePageSize = 100

// 新建/引用会话不调用 loadMessages；必须主动作废旧会话的在途消息请求，并清掉旧会话的分页游标状态，
// 否则旧会话的 has_more=true 会让新会话第一次流式输出时错误出现「加载更早消息」。
function resetMessagesForNewSession() {
  messageRequestSeq++
    loadingMessages.value = false
    loadingEarlierMessages.value = false
    hasEarlierMessages.value = false
    messages.value = []
    messagesLoadError.value = false
    toolCallsLoadError.value = false
    attachmentsLoadError.value = false
    toolCalls.value = []
  attachments.value = []
}

async function loadMessages() {
  const sessionId = activeId.value
  const seq = ++messageRequestSeq
  loadingEarlierMessages.value = false
  hasEarlierMessages.value = false
  if (!sessionId) return
    loadingMessages.value = true
    messagesLoadError.value = false
    toolCallsLoadError.value = false
    attachmentsLoadError.value = false
  try {
    const res = await listAssistantMessages(sessionId, { limit: messagePageSize })
    if (seq !== messageRequestSeq || activeId.value !== sessionId) return
    messages.value = res.items ?? []
    hasEarlierMessages.value = res.has_more ?? false
    // 若本会话正在流式生成，保留尚未落库的本地占位回答，避免切换回来时增量丢失
    if (streamingMessage && streamingSessionId.value === sessionId) messages.value.push(streamingMessage)
    // 进入会话/首屏加载后定位到最新消息（长会话取的是最近 100 条）
    void scrollMessagesToBottom()
    void loadToolCalls()
    void loadAttachments()
  } catch (err) {
    if (seq !== messageRequestSeq || activeId.value !== sessionId) return
    messagesLoadError.value = true
    showApiError(err, t('assistant.messagesFailed'))
  } finally {
    if (seq === messageRequestSeq) loadingMessages.value = false
  }
}

// loadEarlierMessages：以当前最早一条消息为 before 游标向前取一页并合并到列表头部。
async function loadEarlierMessages() {
  const sessionId = activeId.value
  if (!sessionId || loadingEarlierMessages.value || !hasEarlierMessages.value || !messages.value.length) return
  const seq = messageRequestSeq
  const before = messages.value[0].id
  const box = messagesBox.value
  const prevScrollHeight = box?.scrollHeight ?? 0
  const prevScrollTop = box?.scrollTop ?? 0
  loadingEarlierMessages.value = true
  try {
    const res = await listAssistantMessages(sessionId, { limit: messagePageSize, before })
    if (seq !== messageRequestSeq || activeId.value !== sessionId) return
    const known = new Set(messages.value.map((m) => m.id))
    const older = (res.items ?? []).filter((m) => !known.has(m.id))
    messages.value = [...older, ...messages.value]
    hasEarlierMessages.value = res.has_more ?? false
    if (box && older.length) {
      await nextTick()
      // 保持阅读锚点：前置插入后把新增高度补偿到 scrollTop，用户仍看到点击前的那条消息
      box.scrollTop = box.scrollHeight - prevScrollHeight + prevScrollTop
    }
  } catch (err) {
    if (seq !== messageRequestSeq || activeId.value !== sessionId) return
    showApiError(err, t('assistant.messagesFailed'))
  } finally {
    if (seq === messageRequestSeq) loadingEarlierMessages.value = false
  }
}

const attachmentAccept = '.txt,.md,.markdown,.csv,.json,.log,.yaml,.yml'
const attachmentMaxBytes = 100 * 1024
const attachmentExts = ['txt', 'md', 'markdown', 'csv', 'json', 'log', 'yaml', 'yml']
const attachmentMaxCount = 5

let attachmentRequestSeq = 0

async function loadAttachments() {
  const sessionId = activeId.value
  const seq = ++attachmentRequestSeq
  if (!sessionId) {
    attachments.value = []
    attachmentsLoadError.value = false
    return
  }
  attachmentsLoadError.value = false
  try {
    const res = await listAssistantAttachments(sessionId)
    if (seq !== attachmentRequestSeq || activeId.value !== sessionId) return
    attachments.value = res.items ?? []
  } catch {
    if (seq === attachmentRequestSeq && activeId.value === sessionId) attachmentsLoadError.value = true
  }
}

function pickAttachment() {
  if (uploadingAttachment.value || deletingAttachmentId.value) return
  attachmentInput.value?.click()
}

async function onAttachmentFile(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (uploadingAttachment.value) return
  const sessionId = activeId.value
  if (!files.length || !sessionId) return

  const valid = files.filter((file) => {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
    return attachmentExts.includes(ext) && file.size > 0 && file.size <= attachmentMaxBytes
  })
  if (valid.length !== files.length) {
    showApiError(new Error('invalid attachment'), t('assistant.attachmentInvalid'))
  }
  const remaining = Math.max(0, attachmentMaxCount - attachments.value.length)
  const toUpload = valid.slice(0, remaining)
  if (valid.length > toUpload.length) {
    ElMessage.warning(t('assistant.attachmentLimit'))
  }
  if (!toUpload.length) return

  uploadingAttachment.value = true
  uploadingAttachmentSessionId.value = sessionId
  try {
    for (const file of toUpload) {
      try {
        const content = await file.text()
        await createAssistantAttachment(sessionId, file.name, content)
      } catch (err) {
        showApiError(err, t('assistant.attachmentUploadFailed'))
      }
    }
    if (activeId.value === sessionId) await loadAttachments()
  } finally {
    uploadingAttachment.value = false
    uploadingAttachmentSessionId.value = ''
  }
}

async function removeAttachment(att: AssistantAttachment) {
  const sessionId = activeId.value
  if (!sessionId || deletingAttachmentId.value) return
  deletingAttachmentId.value = att.id
  try {
    await deleteAssistantAttachment(sessionId, att.id)
    // 等待期间已切到其它会话时，不刷新新会话的附件列表；原会话下次进入时会重新加载
    if (activeId.value === sessionId) await loadAttachments()
  } catch (err) {
    showApiError(err, t('assistant.attachmentDeleteFailed'))
  } finally {
    deletingAttachmentId.value = ''
  }
}

let toolCallRequestSeq = 0

async function loadToolCalls() {
  const sessionId = activeId.value
  const seq = ++toolCallRequestSeq
  if (!sessionId) {
    toolCalls.value = []
    toolCallsLoadError.value = false
    return
  }
  toolCallsLoadError.value = false
  try {
    const res = await listAssistantToolCalls(sessionId)
    if (seq !== toolCallRequestSeq || activeId.value !== sessionId) return
    toolCalls.value = res.items ?? []
  } catch {
    if (seq === toolCallRequestSeq && activeId.value === sessionId) toolCallsLoadError.value = true
  }
}

async function approveTool(id: string) {
  await decideToolCall(id, 'approve')
}

async function rejectTool(id: string) {
  await decideToolCall(id, 'reject')
}

async function decideToolCall(id: string, action: 'approve' | 'reject') {
  const sessionId = activeId.value
  if (!sessionId || toolActionId.value) return
  toolActionId.value = id
  toolActionKind.value = action
  try {
    if (action === 'approve') await approveAssistantToolCall(sessionId, id)
    else await rejectAssistantToolCall(sessionId, id)
    // 待审批/已批准等统计随审批变化，管理员面板需要刷新
    void loadStats()
    // 等待期间切换会话：不再刷新当前会话，返回原会话时 loadToolCalls 会取到最新状态
    if (activeId.value === sessionId) await loadToolCalls()
  } catch (err) {
    showApiError(err, t('assistant.toolActionFailed'))
  } finally {
    toolActionId.value = ''
    toolActionKind.value = ''
  }
}

let projectListSeq = 0

async function loadProjects() {
  const seq = ++projectListSeq
  projectsLoadError.value = false
  try {
    const list = await listProjects('active')
    if (seq !== projectListSeq) return
    projects.value = list
    // 选项被其它标签页归档/移出后，不再保留指向不可用项目的待创建选择
    if (newProject.value && !list.some((p) => p.id === newProject.value)) {
      newProject.value = ''
    }
  } catch {
    if (seq !== projectListSeq) return
    projectsLoadError.value = true
  }
}

let usageRequestSeq = 0
const usageLoadError = ref(false)

async function loadUsage() {
  const seq = ++usageRequestSeq
  usageLoadError.value = false
  try {
    const res = await getAssistantUsage()
    if (seq !== usageRequestSeq) return
    usage.value = res
  } catch {
    if (seq === usageRequestSeq) usageLoadError.value = true
  }
}

// loadStats 只有 admin 能取到；403 时静默隐藏面板。版本号保证多次刷新只采纳最新响应。
let statsRequestSeq = 0
const statsLoadError = ref(false)

async function loadStats() {
  const seq = ++statsRequestSeq
  if (!isAdmin.value) {
    stats.value = null
    statsLoadError.value = false
    return
  }
  statsLoadError.value = false
  try {
    const res = await getAssistantStats(7)
    if (seq !== statsRequestSeq) return
    stats.value = res
  } catch {
    if (seq === statsRequestSeq) statsLoadError.value = true
  }
}

function selectSession(id: string) {
  activeId.value = id
  messages.value = []
  messagesLoadError.value = false
  toolCalls.value = []
  attachments.value = []
  void loadMessages()
}

async function createSession() {
  if (creating.value) return
  creating.value = true
  try {
    const session = await createAssistantSession('', newProject.value)
    activeId.value = session.id
    resetMessagesForNewSession()
    const hadViewFilter = showArchived.value || search.value.trim() !== ''
    if (showArchived.value) showArchived.value = false
    if (search.value.trim() !== '') search.value = ''
    if (hadViewFilter) {
      // 归档/搜索过滤下列表里不能只插入新生效会话：清空视图过滤并重新拉取活跃列表，
      // 否则随后 refreshSessionsAfterRun 按旧过滤查询会把新会话从列表移除
      await loadSessions()
    } else {
      sessions.value = [session, ...sessions.value]
    }
    void loadStats()
  } catch (err) {
    showApiError(err, t('assistant.createFailed'))
  } finally {
    creating.value = false
  }
}

async function sendMessage() {
  if (sending.value || quotaRevalidating.value) return
  const content = draft.value.trim()
  const sessionId = activeId.value
  if (!content || !sessionId) return
  if (quotaExhausted.value) {
    // 页面可能跨过上海零点仍保留昨天的 usage：先重拉一次今日用量，确实用尽才拦截
    quotaRevalidating.value = true
    try {
      await loadUsage()
    } finally {
      quotaRevalidating.value = false
    }
    if (quotaExhausted.value) {
      ElMessage.warning(t('assistant.quotaExhausted'))
      return
    }
    // 重拉用量期间用户可能已切走：不要把旧会话输入框里的内容发到旧会话
    if (activeId.value !== sessionId) return
  }
  if (composerAttachmentsBusy.value) {
    ElMessage.warning(t('assistant.attachmentBusy'))
    return
  }
  sending.value = true
  streamingSessionId.value = sessionId
  currentRunId.value = ''
  stopping.value = false
  streamingMessage = null
  // 发送后本轮本地消息为准：作废发送前发起、可能在流式期间才返回的消息列表请求
  messageRequestSeq++
  loadingMessages.value = false
  loadingEarlierMessages.value = false
  // 用户主动发送时定位到底部，随后流式增量只在仍接近底部时跟随
  void scrollMessagesToBottom()
  const streamingId = '__streaming__'
  let settled = false
  const syncAfterStreamAbort = () => {
    streamingMessage = null
    if (activeId.value === sessionId) {
      messages.value = messages.value.filter((m) => m.id !== streamingId)
      // 服务端可能已落库本轮 user 消息；按 SSE error 的同样口径重拉持久化状态
      void loadMessages()
    }
    // run 可能已创建并计入配额/触发自动标题，与 SSE error 路径一致刷新派生状态
    void loadUsage()
    void refreshSessionsAfterRun()
    void loadStats()
  }
  try {
    await startAssistantRunStream(sessionId, content, {
      onRun: (runId) => {
        currentRunId.value = runId
      },
      onDelta: (delta) => {
        const stickToBottom = isMessagesNearBottom()
        if (!streamingMessage) {
          streamingMessage = reactive({
            id: streamingId,
            session_id: sessionId,
            role: 'assistant',
            content: '',
            created_at: new Date().toISOString()
          }) as AssistantMessage
        }
        // 必须通过响应式代理写入，否则前端不会随增量事件实时重绘
        streamingMessage.content += delta
        if (activeId.value === sessionId && !messages.value.some((m) => m.id === streamingId)) {
          messages.value.push(streamingMessage)
        }
        if (stickToBottom) void scrollMessagesToBottom()
      },
      onResult: (result) => {
        if (activeId.value === sessionId) {
          const stickToBottom = isMessagesNearBottom()
          // 作废可能仍在途的切换消息请求，并把本轮结果合并进已加载历史
          messageRequestSeq++
          loadingMessages.value = false
          loadingEarlierMessages.value = false
          // result.messages 只包含本轮新增的用户/助手消息；按 id 合并到已加载历史，不能整体覆盖
          const merged = messages.value.filter((m) => m.id !== streamingId)
          const indexById = new Map(merged.map((m, idx) => [m.id, idx]))
          for (const m of result.messages) {
            const idx = indexById.get(m.id)
            if (idx === undefined) {
              indexById.set(m.id, merged.length)
              merged.push(m)
            } else {
              merged[idx] = m
            }
          }
          messages.value = merged
          // 流式期间用户可能已经在输入下一个问题：只有草稿仍等于本轮发送的内容时才清空
          if (draft.value.trim() === content) draft.value = ''
          // 本轮可能新产生/更新了工具调用（如 propose_log_entry 待审批），刷新面板使其立即可见
          void loadToolCalls()
          if (stickToBottom) void scrollMessagesToBottom()
        }
        streamingMessage = null
        currentRunId.value = ''
        stopping.value = false
        void loadUsage()
        void refreshSessionsAfterRun()
        void loadStats()
        settled = true
      },
      onError: (message) => {
        settled = true
        streamingMessage = null
        if (activeId.value === sessionId) {
          messages.value = messages.value.filter((m) => m.id !== streamingId)
          // 服务端可能已落库本轮 user 消息（上游失败时 run 仍为 failed）；重拉消息以反映持久化状态，
          // 占位回答已移除，草稿保持供用户重试/修改。
          void loadMessages()
        }
        // run 创建即计入配额，失败尝试也计数；user 消息落库时还可能触发首条自动命名
        void loadUsage()
        void refreshSessionsAfterRun()
        void loadStats()
        showApiError(new Error(message), t('assistant.sendFailed'))
      }
    })
    // 流在 result/error 之前被对端关闭（无 done 语义）：不能把占位永远留在列表里
    if (!settled) {
      syncAfterStreamAbort()
      showApiError(new Error('stream ended unexpectedly'), t('assistant.sendFailed'))
    }
  } catch (err) {
    // result/error 已正常处理完后连接再抛错（如 result 后、done 前重置）：本轮已成功，不误报失败/重拉
    if (!settled) {
      syncAfterStreamAbort()
      showApiError(err, t('assistant.sendFailed'))
    }
  } finally {
    sending.value = false
    streamingSessionId.value = ''
    currentRunId.value = ''
    stopping.value = false
    streamingMessage = null
  }
}

async function stopGeneration() {
  const sessionId = streamingSessionId.value
  const runId = currentRunId.value
  if (!sessionId || !runId || stopping.value) return
  stopping.value = true
  try {
    await cancelAssistantRun(sessionId, runId)
  } catch (err) {
    stopping.value = false
    // 等待取消接口期间该 run 已自然结束/被替换：不再对已成功的本轮误报「停止生成失败」
    if (currentRunId.value !== runId) return
    // 服务端 CancelRun 对已不在运行中的 run 返回 400 invalid_request；若 SSE result 尚在传输途中，
    // 同样属于「已经结束」，不弹失败提示，等待 result 正常收尾。
    if (isApiError(err) && err.status === 400) return
    showApiError(err, t('assistant.stopFailed'))
  }
}

// openAdminSession：管理员只读查看他人会话内容（服务端每次读取写审计；附件仅显示文件名）。
let adminSessionSeq = 0

async function openAdminSession(sessionId: string) {
  const seq = ++adminSessionSeq
  adminSessionTargetId.value = sessionId
  adminSessionLoading.value = true
  adminSessionDialog.value = true
  adminSessionDetail.value = null
  adminSessionLoadError.value = false
  try {
    const detail = await getAdminAssistantSession(sessionId)
    if (seq !== adminSessionSeq) return
    adminSessionDetail.value = detail
  } catch (err) {
    if (seq !== adminSessionSeq) return
    adminSessionLoadError.value = true
    showApiError(err, t('assistant.adminSessionLoadFailed'))
  } finally {
    if (seq === adminSessionSeq) adminSessionLoading.value = false
  }
}

async function openShareDialog() {
  createdShareUrl.value = ''
  shareDays.value = 7
  shareNow.value = Date.now()
  // 清空上一个会话的分享列表，失败时也不会残留可误操作的旧链接
  shares.value = []
  shareDialog.value = true
  await loadShares()
}

let shareListSeq = 0

async function loadShares() {
  const sessionId = activeId.value
  const seq = ++shareListSeq
  if (!sessionId) {
    sharesLoading.value = false
    sharesLoadError.value = false
    return
  }
  sharesLoading.value = true
  sharesLoadError.value = false
  try {
    const res = await listAssistantShares(sessionId)
    if (seq !== shareListSeq || activeId.value !== sessionId) return
    shares.value = res.items ?? []
    shareNow.value = Date.now()
  } catch (err) {
    if (seq !== shareListSeq || activeId.value !== sessionId) return
    sharesLoadError.value = true
    showApiError(err, t('assistant.shareLoadFailed'))
  } finally {
    if (seq === shareListSeq) sharesLoading.value = false
  }
}

async function createShare() {
  const sessionId = activeId.value
  if (!sessionId || creatingShare.value) return
  creatingShare.value = true
  creatingShareSessionId.value = sessionId
  try {
    const res = await createAssistantShare(sessionId, shareDays.value)
    // 等待期间关闭弹窗并切到其它会话时，不把原会话的链接显示到当前弹窗
    if (activeId.value !== sessionId) return
    createdShareUrl.value = `${window.location.origin}/share/${res.token}`
    await loadShares()
  } catch (err) {
    if (activeId.value !== sessionId) return
    showApiError(err, t('assistant.shareCreateFailed'))
  } finally {
    creatingShare.value = false
    creatingShareSessionId.value = ''
  }
}

async function copyShareUrl() {
  if (!createdShareUrl.value) return
  try {
    await copyTextToClipboard(createdShareUrl.value)
    ElMessage.success(t('assistant.shareCopied'))
  } catch {
    showApiError(new Error('copy failed'), t('assistant.shareCopyFailed'))
  }
}

async function copyMessage(m: AssistantMessage) {
  try {
    await copyTextToClipboard(m.content)
    ElMessage.success(m.role === 'assistant' ? t('assistant.answerCopied') : t('assistant.messageCopied'))
  } catch {
    showApiError(new Error('copy failed'), t('assistant.copyFailed'))
  }
}

async function revokeShare(share: AssistantShare) {
  const sessionId = activeId.value
  if (!sessionId || revokingShareId.value) return
  revokingShareId.value = share.id
  try {
    await revokeAssistantShare(sessionId, share.id)
    if (activeId.value !== sessionId) return
    await loadShares()
  } catch (err) {
    if (activeId.value !== sessionId) return
    showApiError(err, t('assistant.shareRevokeFailed'))
  } finally {
    revokingShareId.value = ''
  }
}

function shareIsActive(share: AssistantShare) {
  return !share.revoked_at && new Date(share.expires_at).getTime() > shareNow.value
}

function shareStatusLabel(share: AssistantShare) {
  if (share.revoked_at) return t('assistant.shareStatusRevoked')
  if (new Date(share.expires_at).getTime() <= shareNow.value) return t('assistant.shareStatusExpired')
  return t('assistant.shareStatusActive')
}

function stopShareClock() {
  if (shareClock !== undefined) {
    window.clearInterval(shareClock)
    shareClock = undefined
  }
}

// 分享弹窗保持打开时每秒推进当前时间，过期后状态与「撤销」按钮无需等 focus 即可更新。
watch(shareDialog, (open) => {
  stopShareClock()
  if (open) {
    shareNow.value = Date.now()
    shareClock = window.setInterval(() => {
      shareNow.value = Date.now()
    }, 1_000)
  }
})

async function archiveActive() {
  const sessionId = activeId.value
  if (!sessionId || archiving.value) return
  archiving.value = true
  archivingSessionId.value = sessionId
  try {
    await archiveAssistantSession(sessionId)
    void loadStats()
    sessions.value = sessions.value.filter((s) => s.id !== sessionId)
    // 等待期间用户可能已切到其它会话：只移除被归档项，不打断当前查看的会话
    if (activeId.value !== sessionId) return
    activeId.value = sessions.value[0]?.id ?? ''
    messages.value = []
    messagesLoadError.value = false
    toolCalls.value = []
    attachments.value = []
    if (activeId.value) await loadMessages()
  } catch (err) {
    showApiError(err, t('assistant.archiveFailed'))
  } finally {
    archiving.value = false
    archivingSessionId.value = ''
  }
}

async function summarizeActive() {
  const target = activeSession.value
  if (!target || summarizing.value) return
  summarizing.value = true
  summarizingSessionId.value = target.id
  try {
    const updated = await summarizeAssistantSession(target.id)
    const idx = sessions.value.findIndex((s) => s.id === updated.id)
    if (idx >= 0) sessions.value[idx] = updated
  } catch (err) {
    showApiError(err, t('assistant.summarizeFailed'))
  } finally {
    summarizing.value = false
    summarizingSessionId.value = ''
  }
}

async function exportActive() {
  const target = activeSession.value
  if (!target || exporting.value) return
  exporting.value = true
  exportingSessionId.value = target.id
  try {
    const markdown = await exportAssistantSession(target.id)
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `assistant-${target.id}.md`
    link.style.display = 'none'
    document.body.appendChild(link)
    try {
      link.click()
    } finally {
      link.remove()
      // 部分浏览器在 click 返回后才真正开始下载，延后一拍释放 object URL 避免下载被取消
      window.setTimeout(() => URL.revokeObjectURL(url), 0)
    }
  } catch (err) {
    showApiError(err, t('assistant.exportFailed'))
  } finally {
    exporting.value = false
    exportingSessionId.value = ''
  }
}

async function renameActive() {
  const target = activeSession.value
  if (!target || renaming.value) return
  let result: { value: string } | null = null
  try {
    result = await ElMessageBox.prompt(t('assistant.renamePrompt'), t('assistant.rename'), {
      inputValue: target.title,
      confirmButtonText: t('common.confirm'),
      cancelButtonText: t('common.cancel')
    })
  } catch {
    return
  }
  const title = result?.value.trim() ?? ''
  if (!title) return
  renaming.value = true
  renamingSessionId.value = target.id
  try {
    const updated = await updateAssistantSession(target.id, { title })
    const idx = sessions.value.findIndex((s) => s.id === updated.id)
    if (idx >= 0) sessions.value[idx] = updated
  } catch (err) {
    showApiError(err, t('assistant.renameFailed'))
  } finally {
    renaming.value = false
    renamingSessionId.value = ''
  }
}

async function restoreActive() {
  const sessionId = activeId.value
  if (!sessionId || restoring.value) return
  restoring.value = true
  restoringSessionId.value = sessionId
  try {
    await updateAssistantSession(sessionId, { status: 'active' })
    void loadStats()
    sessions.value = sessions.value.filter((s) => s.id !== sessionId)
    // 等待期间已切换会话时不改变当前选择
    if (activeId.value !== sessionId) return
    activeId.value = sessions.value[0]?.id ?? ''
    messages.value = []
    messagesLoadError.value = false
    toolCalls.value = []
    attachments.value = []
    if (activeId.value) await loadMessages()
  } catch (err) {
    showApiError(err, t('assistant.restoreFailed'))
  } finally {
    restoring.value = false
    restoringSessionId.value = ''
  }
}

onMounted(() => {
  window.addEventListener('focus', handleAssistantFocus)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  void init()
})

let lastAssistantFocusAt = 0
const ASSISTANT_FOCUS_DEDUPE_MS = 500

function handleAssistantFocus() {
  if (document.visibilityState === 'hidden') return
  // 浏览器切回标签页常同时/紧邻触发 window focus 与 visibilitychange，短时间只刷新一次。
  const now = Date.now()
  if (now - lastAssistantFocusAt < ASSISTANT_FOCUS_DEDUPE_MS) return
  lastAssistantFocusAt = now
  // 跨日返回页面时恢复今日用量/管理员统计（配额按钮由此解除禁用）
  void loadUsage()
  void loadStats()
  // 其它标签页可能新建/归档了项目：回到页面时刷新新建会话的项目选项
  void loadProjects()
  // 分享弹窗打开时顺带刷新列表，过期状态/撤销按钮随当前时间更新
  if (shareDialog.value) void loadShares()
  // 管理员调用记录弹窗打开时刷新，待审批/已处理状态与其它管理员的操作保持同步
  if (callsDialog.value) void loadAdminCalls()
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible') handleAssistantFocus()
}

onBeforeUnmount(() => {
  stopShareClock()
  window.removeEventListener('focus', handleAssistantFocus)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})

// init：先加载会话，再消费从日志/Issue 页带来的引用草稿；有引用时自动新建会话并预填输入框。
async function init() {
  void loadProjects()
  void loadUsage()
  void loadStats()
  await loadSessions()
  const quote = consumeAssistantQuote()
  if (quote) await startQuotedSession(quote)
}

async function startQuotedSession(quote: AssistantQuote) {
  try {
    const session = await createAssistantSession(`引用：${quote.title}`)
    activeId.value = session.id
    resetMessagesForNewSession()
    const hadViewFilter = showArchived.value || search.value.trim() !== ''
    if (showArchived.value) showArchived.value = false
    if (search.value.trim() !== '') search.value = ''
    if (hadViewFilter) {
      await loadSessions()
    } else {
      sessions.value = [session, ...sessions.value]
    }
    void loadStats()
    draft.value = quote.text
  } catch (err) {
    showApiError(err, t('assistant.createFailed'))
  }
}
</script>

<style scoped>
.assistant-page {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  gap: var(--space-4);
  height: calc(100vh - 140px);
}
.assistant-side,
.assistant-main {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: var(--space-3);
  overflow: auto;
}
.assistant-side-head,
.assistant-main-head,
.assistant-compose-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.assistant-side-head h2 {
  margin: 0;
  font-size: var(--fs-body);
}
.assistant-side-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.assistant-project-select {
  width: 110px;
}
.assistant-search {
  margin-top: var(--space-2);
}
.assistant-archived-toggle {
  margin-top: var(--space-1);
}
.assistant-usage {
  margin-top: var(--space-1);
  font-size: var(--fs-body-sm);
  color: var(--text-3);
}
.assistant-stats {
  margin-top: var(--space-2);
  padding: var(--space-2);
  background: var(--surface-2);
  border-radius: var(--radius-sm);
  font-size: var(--fs-body-sm);
  color: var(--text-2);
}
.assistant-stats-title {
  font-weight: 600;
  margin-bottom: var(--space-1);
}
.assistant-stats-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.assistant-stats-warn {
  color: var(--warn);
  font-weight: 600;
}
.assistant-admin-actions {
  margin-top: var(--space-2);
}
.assistant-calls-filters {
  display: flex;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}
.assistant-share-create {
  display: flex;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}
.assistant-share-link {
  display: grid;
  gap: var(--space-1);
  margin-bottom: var(--space-2);
}
.assistant-share-hint {
  margin: 0;
  color: var(--text-3);
  font-size: 12px;
}
.assistant-call-detail {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-2);
  font-size: var(--fs-body-sm);
  color: var(--text-2);
}
.assistant-call-label {
  display: inline-block;
  min-width: 96px;
  color: var(--text-3);
}
.assistant-call-params {
  margin: var(--space-1) 0 0;
  padding: var(--space-2);
  background: var(--surface-2);
  border-radius: var(--radius-sm);
  font-size: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 240px;
  overflow: auto;
}
.assistant-call-detail-actions {
  margin-top: var(--space-2);
}
.assistant-admin-session {
  display: grid;
  gap: var(--space-2);
  min-height: 120px;
}
.assistant-admin-session-meta {
  display: grid;
  gap: var(--space-1);
}
.assistant-admin-session-owner {
  color: var(--text-3);
  font-size: 12px;
}
.assistant-admin-session-summary {
  margin: 0;
  white-space: pre-wrap;
}
.assistant-admin-session-atts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  align-items: center;
  color: var(--text-3);
  font-size: 12px;
}
.assistant-admin-session-messages {
  display: grid;
  gap: var(--space-2);
  max-height: 360px;
  overflow: auto;
}
.assistant-admin-session-message {
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: var(--space-2);
}
.assistant-admin-session-role {
  color: var(--text-3);
  display: inline-block;
  font-size: 12px;
  margin-bottom: var(--space-1);
}
.assistant-admin-session-text {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.assistant-admin-session-note {
  color: var(--text-3);
  font-size: 12px;
  margin: 0;
}
.assistant-shared {
  margin-left: var(--space-1);
  padding: 0 var(--space-1);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  font-size: var(--fs-body-sm);
  color: var(--text-3);
}
.assistant-main-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.assistant-summary {
  margin: var(--space-2) 0 0;
  padding: var(--space-2);
  background: var(--surface-2);
  border-radius: var(--radius-sm);
  font-size: var(--fs-body-sm);
  color: var(--text-2);
}
.assistant-toolcalls {
  margin: var(--space-2) 0 0;
  padding: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  font-size: var(--fs-body-sm);
}
.assistant-toolcall {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-1);
  flex-wrap: wrap;
}
.assistant-toolcall-params {
  flex: 1 1 180px;
  min-width: 0;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.assistant-toolcall-status {
  color: var(--text-2);
}
.assistant-toolcall-status.pending_approval {
  color: var(--warn);
}
.assistant-toolcall-status.approved {
  color: var(--ok);
}
.assistant-toolcall-status.rejected,
.assistant-toolcall-status.failed {
  color: var(--danger);
}
.assistant-loading,
.assistant-messages-loading {
  height: 120px;
}
.assistant-sessions {
  list-style: none;
  margin: var(--space-2) 0 0;
  padding: 0;
}
.assistant-session {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  cursor: pointer;
  color: var(--text-2);
}
.assistant-session.active {
  background: var(--surface-2);
  color: var(--text-1);
}
.assistant-session-time {
  font-size: var(--fs-body-sm);
  color: var(--text-3);
}
.assistant-main {
  display: flex;
  flex-direction: column;
}
.assistant-messages {
  flex: 1;
  overflow: auto;
  margin: var(--space-3) 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.assistant-load-earlier {
  display: flex;
  justify-content: center;
  flex-shrink: 0;
}
.assistant-message {
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-md);
  background: var(--surface-2);
}
.assistant-message.user {
  align-self: flex-end;
  max-width: 80%;
}
.assistant-message.assistant {
  align-self: flex-start;
  max-width: 80%;
}
.assistant-message-role {
  font-size: var(--fs-body-sm);
  color: var(--text-3);
  margin-bottom: 2px;
}
.assistant-message-content {
  white-space: pre-wrap;
  word-break: break-word;
}
.assistant-compose {
  margin-top: auto;
}
.assistant-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  align-items: center;
  margin-top: var(--space-1);
}
.assistant-inline-error {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--danger);
  font-size: var(--fs-body-sm);
}
.assistant-projects-error {
  margin-bottom: var(--space-2);
}
.assistant-sessions-error {
  margin-bottom: var(--space-2);
}
.assistant-messages-error {
  margin-bottom: var(--space-2);
}
.assistant-attachment-input {
  display: none;
}
.assistant-compose-actions {
  margin-top: var(--space-2);
}
.assistant-hint {
  font-size: var(--fs-body-sm);
  color: var(--text-3);
}
.assistant-placeholder {
  display: flex;
  height: 100%;
  align-items: center;
  justify-content: center;
}
</style>
