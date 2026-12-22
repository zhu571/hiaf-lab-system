import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { resolveRouteGuard } from './guard'
import { recoverFromChunkLoadError } from './chunkError'

// 路由级代码分割：所有页面组件懒加载，首屏只下载当前路由需要的 chunk
const LoginView = () => import('../views/LoginView.vue')
const ShareView = () => import('../views/ShareView.vue')
const ProjectsView = () => import('../views/ProjectsView.vue')
const DailyReportView = () => import('../views/DailyReportView.vue')
const IssuesView = () => import('../views/IssuesView.vue')
const ExperiencesView = () => import('../views/ExperiencesView.vue')
const AssistantView = () => import('../views/AssistantView.vue')
const AuditView = () => import('../views/AuditView.vue')
const SettingsView = () => import('../views/SettingsView.vue')
const DailyHistoryView = () => import('../views/DailyHistoryView.vue')
const AdminUsersView = () => import('../views/AdminUsersView.vue')
const AgentCandidatesView = () => import('../views/AgentCandidatesView.vue')
const RunListView = () => import('../views/RunListView.vue')
const RunDetailView = () => import('../views/RunDetailView.vue')
const StepTemplatesView = () => import('../views/StepTemplatesView.vue')
const TestDataView = () => import('../views/TestDataView.vue')
const RFMatchingView = () => import('../views/RFMatchingView.vue')
const AssemblyView = () => import('../views/AssemblyView.vue')
const AttachmentView = () => import('../views/AttachmentView.vue')
const InstrumentMeasureView = () => import('../views/InstrumentMeasureView.vue')
const GasControlView = () => import('../views/GasControlView.vue')
const SensorsView = () => import('../views/SensorsView.vue')
const ElectricalMonitorView = () => import('../views/ElectricalMonitorView.vue')
const TodoView = () => import('../views/TodoView.vue')
const DailyReportDetailView = () => import('../views/DailyReportDetailView.vue')
const DailyReportShell = () => import('@/layouts/DailyReportShell.vue')
const ProjectLayout = () => import('@/layouts/ProjectLayout.vue')
const ProjectDashboard = () => import('@/components/business/ProjectDashboard.vue')
const ProjectLogsView = () => import('../views/ProjectLogsView.vue')
const ProjectScansView = () => import('../views/ProjectScansView.vue')
const LogDetailView = () => import('../views/LogDetailView.vue')
const MyLogsView = () => import('../views/MyLogsView.vue')
const TeamDailyReportDetailView = () => import('../views/TeamDailyReportDetailView.vue')
const ManualView = () => import('../views/ManualView.vue')
const AlertCenterView = () => import('../views/AlertCenterView.vue')

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: () => import('@/views/DashboardView.vue'), meta: { titleKey: 'nav.home' } },
    { path: '/login', component: LoginView, meta: { public: true } },
    { path: '/share/:token', component: ShareView, meta: { public: true } },
    { path: '/projects', component: ProjectsView, meta: { titleKey: 'nav.projects' } },
		{ path: '/my-logs', component: MyLogsView, meta: { titleKey: 'nav.myLogs' } },
    {
      path: '/daily-report',
      component: DailyReportShell,
      meta: { titleKey: 'nav.dailyReport' },
      children: [
        { path: '', component: DailyReportView, meta: { titleKey: 'nav.dailyReport' } },
        { path: 'history', component: DailyHistoryView, meta: { titleKey: 'nav.dailyReport' } }
      ]
    },
    {
      path: '/projects/:id',
      component: ProjectLayout,
      meta: { titleKey: 'nav.projects' },
      children: [
        { path: '', component: ProjectDashboard, meta: { titleKey: 'nav.projects' } },
        { path: 'logs', component: ProjectLogsView, meta: { titleKey: 'nav.projects' } },
        { path: 'issues', component: IssuesView, meta: { titleKey: 'nav.projects' } },
        { path: 'experiment-runs', component: RunListView, meta: { titleKey: 'nav.projects' } },
        { path: 'test-data', component: TestDataView, meta: { titleKey: 'nav.projects' } },
        { path: 'rf-matching', component: RFMatchingView, meta: { titleKey: 'nav.projects' } },
    { path: 'scans', component: ProjectScansView, meta: { titleKey: 'nav.projects' } },
        { path: 'assembly', component: AssemblyView, meta: { titleKey: 'nav.projects' } }
      ]
    },
    { path: '/experiment-runs/:id', component: RunDetailView, meta: { titleKey: 'mobile.title.runDetail' } },
    { path: '/step-templates', component: StepTemplatesView, meta: { titleKey: 'mobile.title.stepTemplates' } },
    { path: '/attachments', component: AttachmentView, meta: { titleKey: 'nav.attachments' } },
    { path: '/instrument-measure', component: InstrumentMeasureView, meta: { titleKey: 'nav.instruments' } },
    { path: '/gas-control', component: GasControlView, meta: { titleKey: 'nav.gasControl' } },
    { path: '/sensors', component: SensorsView, meta: { titleKey: 'nav.sensors' } },
    { path: '/electrical', component: ElectricalMonitorView, meta: { titleKey: 'nav.electrical' } },
    { path: '/todos', component: TodoView, meta: { titleKey: 'nav.todos' } },
    { path: '/experiences', component: ExperiencesView, meta: { titleKey: 'nav.experiences' } },
    { path: '/assistant', component: AssistantView, meta: { titleKey: 'nav.assistant' } },
    { path: '/audit', component: AuditView, meta: { titleKey: 'nav.audit' } },
    { path: '/alerts', component: AlertCenterView, meta: { titleKey: 'nav.alert' } },
    { path: '/settings', component: SettingsView, meta: { titleKey: 'nav.settings' } },
    { path: '/manual', component: ManualView, meta: { titleKey: 'nav.manual' } },
    { path: '/daily-reports/:id', component: DailyReportDetailView, meta: { titleKey: 'mobile.title.dailyReportDetail' } },
    { path: '/logs/:id', component: LogDetailView, meta: { titleKey: 'mobile.title.logDetail' } },
		{ path: '/projects/:id/daily-reports/:reportId', component: TeamDailyReportDetailView, meta: { titleKey: 'mobile.title.dailyReportDetail' } },
    { path: '/admin/users', component: AdminUsersView, meta: { admin: true, titleKey: 'nav.adminUsers' } },
    { path: '/agent-candidates', component: AgentCandidatesView, meta: { reviewer: true, titleKey: 'nav.aiReview' } },
    // 兼容重定向：保留旧链接不 404
    { path: '/issues', redirect: '/projects' },
    { path: '/daily-reports', redirect: '/daily-report/history' },
    { path: '/runs/:id', redirect: (to) => ({ path: '/experiment-runs/' + to.params.id, query: to.query, hash: to.hash }) },
    { path: '/projects/:id/runs', redirect: '/projects/:id/experiment-runs' },
    { path: '/instruments', redirect: '/instrument-measure' },
    // catch-all 404：未匹配路径回首页（未登录时仍被守卫送去 /login）
    { path: '/:pathMatch(.*)*', redirect: '/' }
  ]
})

// 守卫（重构方案 §3.6）：loadMe + 纯函数 resolveRouteGuard + 应用结果。
// 四规则语义（非 public 即需登录 / admin 越权 / reviewer 越权 / must_change_password）见 guard.ts。
router.beforeEach(async (to) => {
  const auth = useAuthStore()
  if (!to.meta.public && !auth.ready) {
    try {
      await auth.loadMe()
    } catch {
      return '/login'
    }
  }
  return resolveRouteGuard(to, { ready: auth.ready, user: auth.user })
})

// 路由懒加载 chunk 失败（旧页面请求已下线的哈希文件、网络瞬断等）时自动整页导航到目标路由一次，
// 让浏览器重新获取最新 index 与当前 chunk；10 秒内同目标重复失败不刷新，避免无限循环。
router.onError((error, to) => {
  const target = to?.fullPath || `${window.location.pathname}${window.location.search}${window.location.hash}`
  recoverFromChunkLoadError(error, target)
})

export default router
