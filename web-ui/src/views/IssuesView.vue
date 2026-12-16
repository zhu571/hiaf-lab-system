<template>
  <div class="page">
    <div class="toolbar">
      <h2>{{ t('issues.title') }}</h2>
      <el-button type="primary" @click="createDialog = true">{{ t('issues.create') }}</el-button>
    </div>
    <!-- empty 不接线：看板 4 列 + 列内 empty-hint 即空态呈现，保持桌面布局零回归 -->
    <StateBlock :loading="loading && !data.length" :error="error" :error-text="t('issues.loadFailed')" @retry="refresh">
      <KanbanBoard :columns="boardColumns">
        <template #card="{ item }">
          <button class="issue-card" @click="open(item.id)">
            <strong>{{ item.title }}</strong>
            <StatusBadge class="severity-badge" domain="issueSeverity" :value="item.severity" />
            <el-tag v-if="item.ai_generated" class="ai-tag" size="small" type="warning" effect="light">AI</el-tag>
          </button>
        </template>
        <template #empty>{{ t('issues.empty') }}</template>
      </KanbanBoard>
    </StateBlock>
    <el-pagination
      v-model:current-page="page"
      v-model:page-size="perPage"
      class="pager"
      layout="total, sizes, prev, pager, next"
      :page-sizes="[20, 50, 100]"
      :total="total"
      @current-change="onCurrentChange"
      @size-change="onSizeChange"
    />
    <el-drawer v-model="drawer" size="420" :title="t('issues.detail')">
      <div v-if="selected" class="grid">
        <StatusBadge domain="issueStatus" :value="selected.status" />
        <h3>{{ selected.title }}</h3>
        <MarkdownView :source="selected.description" />
        <el-select v-model="targetStatus">
          <el-option v-for="s in statuses" :key="s" :label="statusLabel(s)" :value="s" />
        </el-select>
        <el-input v-model="reason" :placeholder="t('issues.reasonPlaceholder')" />
        <el-button @click="transition">{{ t('issues.updateStatus') }}</el-button>
        <el-button @click="askAssistant">{{ t('issues.askAssistant') }}</el-button>
        <CommentSection :comments="selected.comments || []" @submit="comment" />
      </div>
    </el-drawer>
    <FormDialog v-model="createDialog" :title="t('issues.create')" width="560" @submit="create">
      <el-form-item :label="t('issues.fieldTitle')"><el-input v-model="draft.title" /></el-form-item>
      <el-form-item :label="t('issues.severity')"><el-select v-model="draft.severity"><el-option v-for="s in severities" :key="s" :label="severityLabel(s)" :value="s" /></el-select></el-form-item>
      <el-form-item :label="t('issues.description')"><el-input v-model="draft.description" type="textarea" /></el-form-item>
    </FormDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { showApiError } from '../composables/useNotify'
import StatusBadge from '@/components/base/StatusBadge.vue'
import StateBlock from '@/components/base/StateBlock.vue'
import KanbanBoard from '@/components/base/KanbanBoard.vue'
import FormDialog from '@/components/base/FormDialog.vue'
import CommentSection from '@/components/business/CommentSection.vue'
import MarkdownView from '@/components/business/MarkdownView.vue'
import { useListPage } from '@/composables/useListPage'
import { statusMetaFor } from '@/utils/statusMeta'
import { addIssueComment, createIssue, getIssue, listIssues, transitionIssue, type Issue } from '../api/issues'
import { useProjectStore } from '../stores/project'
import { setAssistantQuote } from '@/utils/assistantQuote'

const route = useRoute()
const router = useRouter()
const projects = useProjectStore()
const { t } = useI18n()
const selected = ref<Issue | null>(null)
const drawer = ref(false)
const createDialog = ref(false)
const targetStatus = ref('open')
const reason = ref('')
const statuses = ['open', 'in_progress', 'resolved', 'closed']
const severities = ['low', 'medium', 'high', 'critical']
const draft = reactive({ title: '', severity: 'medium', description: '' })

const projectId = computed(() => String(route.params.id || projects.current?.id || ''))

const { items: data, loading, error, page, perPage, total, refresh, onCurrentChange, onSizeChange } = useListPage<Issue>(
  async ({ page: currentPage, perPage: currentPerPage }) => {
    await projects.load()
    if (!projectId.value) return { items: [], total: 0 }
    const res = await listIssues(projectId.value, { page: currentPage, per_page: currentPerPage })
    return { items: res.items ?? [], total: res.total ?? 0 }
  },
  { perPage: 20 }
)

const grouped = computed(() => Object.fromEntries(statuses.map((s) => [s, (data.value ?? []).filter((item) => item.status === s)])) as Record<string, Issue[]>)

// 看板列数据（R5 KanbanBoard 接入）：列头圆点色对齐 statusMeta 注册表 graphic（issueStatus 域），未命中回退 --info
const boardColumns = computed(() =>
  statuses.map((s) => ({
    key: s,
    label: statusLabel(s),
    tone: statusMetaFor('issueStatus', s)?.graphic ?? '--info',
    items: grouped.value[s]
  }))
)

// 切换项目回第一页重拉；首屏加载由 useListPage immediate 承担
watch(projectId, () => {
  page.value = 1
  void refresh()
})

// 状态/严重度文案走 statusMeta 注册表 labelKey 国际化，未命中回退原文
function statusLabel(s: string) {
  const m = statusMetaFor('issueStatus', s)
  return m ? t(m.labelKey) : s
}

function severityLabel(s: string) {
  const m = statusMetaFor('issueSeverity', s)
  return m ? t(m.labelKey) : s
}

async function open(id: string) {
  try {
    selected.value = await getIssue(id)
    targetStatus.value = selected.value.status
    drawer.value = true
  } catch (err) {
    showApiError(err, t('issues.statusUpdateFailed'))
  }
}

// askAssistant：把当前 Issue 整理成引用文本，带到 AI 助手页新建会话并预填输入框。
function askAssistant() {
  const item = selected.value
  if (!item) return
  const text = [
    '请基于下面的 Issue 内容分析：',
    '',
    '---',
    `标题：${item.title}`,
    `严重度：${severityLabel(item.severity)}`,
    `状态：${statusLabel(item.status)}`,
    '描述：',
    item.description || '（无）',
    '---',
    '',
    '我的问题：'
  ].join('\n')
  setAssistantQuote({ title: `Issue ${String(item.id).slice(0, 8)}`, text })
  drawer.value = false
  void router.push('/assistant')
}

async function transition() {
  if (!selected.value) return
  const id = selected.value.id
  try {
    await transitionIssue(id, targetStatus.value, reason.value)
    reason.value = ''
    ElMessage.success(t('issues.statusUpdated'))
    await refresh()
    await open(id)
  } catch (err) {
    showApiError(err, t('issues.statusUpdateFailed'))
  }
}

async function comment(content: string) {
  if (!selected.value) return
  try {
    await addIssueComment(selected.value.id, content)
    await open(selected.value.id)
  } catch (err) {
    showApiError(err, t('issues.commentFailed'))
  }
}

async function create() {
  try {
    await createIssue(projectId.value, draft)
    createDialog.value = false
    await refresh()
  } catch (err) {
    showApiError(err, t('issues.createFailed'))
  }
}
</script>

<style scoped>
/* 看板骨架（.board/.column/.column-head/.dot/.count/.empty-hint）已收口 base/KanbanBoard（R5） */

.pager {
  justify-content: flex-end;
  margin-top: 14px;
}

.issue-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-sm);
  cursor: pointer;
  display: grid;
  gap: 8px;
  padding: 12px 14px;
  text-align: left;
  transition: var(--dur-base) var(--ease-standard);
}

.issue-card:hover {
  border-color: var(--brand-400);
  box-shadow: var(--shadow-md);
  transform: translateY(-2px);
}

.issue-card strong {
  color: var(--text-1);
  font-size: 14px;
  line-height: 1.4;
}

/* StatusBadge（el-tag）作为 grid item 防拉伸，对齐 .ai-tag 的 justify-self 处理 */
.severity-badge {
  justify-self: start;
}

.ai-tag {
  justify-self: start;
}
</style>
