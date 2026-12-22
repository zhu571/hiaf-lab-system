# AGENTS.md — 实验室日志管理系统

> 给 AI 编程助手（Codex / Claude Code / Cursor 等）的项目入口文档。  
> 开始写代码前，先读本文档，再按任务读取对应设计文档。
> docs/ 下有同名文件是设计文档索引的副本，以根目录版本为准。

---

## 1. 项目全貌

HIAF 低温气体靶实验室的多人协作日志管理平台。系统已完成从单机 SQLite/ELOG 到全栈模块化架构的过渡。

部署环境是 IMP/HIAF 内网 Rocky Linux 物理机，采用 Docker Compose 单机全栈；外网访问通过 frp + VPS + Nginx HTTPS。

核心能力：

- 多人日志录入、Issue、经验库、项目维度管理。
- AI Agent 辅助解析、分类、生成候选内容，但不得绕过权限、审计和人工审批边界。
- Agent 任务队列带 claim_token 所有权校验（迁移 028）；候选动作可回溯完整 AI 动作时间线（迁移 030，`GET /api/v1/agent/candidates/{id}/trace`）。
- 审计日志 SHA-256 hash 链防篡改（迁移 029）：`GET /api/v1/audit/verify` 支持 from_id/to_id 增量校验，`GET /api/v1/audit/events` 提供审计列表。
- 自动化规则引擎（automation 模块，admin-only）：`/api/v1/admin/automation/rules`。
- 传感器/EPICS/PLC 数据接入和仪器控制。
- InfluxDB 时序数据存储 + Grafana 监控仪表盘。
- EPICS 通道访问网关 + 虚拟 IOC（pyEpics 模拟硬件 PV）。
- ntfy 消息通知。
- Web 触发系统更新：UPDATE_ENGINE=go 为默认（server 经 docker.sock 派发独立 runner 容器执行 git pull + compose 重建）；UPDATE_ENGINE=shell 时 runner 容器改跑 `.hermes/update.sh` 兜底，该脚本也可在宿主机手工执行。
- 宿主机 watchdog 心跳告警（`deploy/scripts/watchdog.sh`，systemd timer 每 60s 探测 lab-server / lab-ioc，只告警不自动重启）。

## 2. 当前仓库状态

系统已全部落地运行。当前 GitHub 仓库：

- `docs/`：API、权限审计、仪器安全、项目设计、Agent 策略、维护策略等设计文档。
- `go-server/`：Go 后端，20+ 个模块包（含 automation、steptemplates、todos、testdata 等）。
- `web-ui/`：Vue 3 + Element Plus 前端，33 个业务视图 + 4 个布局壳 + base/business 分层组件，目录结构与约定见 §5/§6。
- `py-agent/`：Python LightAgent 服务 + EPICS 虚拟 IOC。
- `migrations/`：PostgreSQL 迁移脚本（57 个版本）。
- `deploy/`：Docker Compose（10 个服务）、Dockerfile、secrets。
- `.github/workflows/ci.yml`：Go、前端、Python Agent 三个 CI job。

## 3. 技术栈

| 层 | 技术 |
|----|------|
| 后端 | Go 1.22+，chi 路由，标准库 `net/http` |
| 数据库 | PostgreSQL 16，golang-migrate/migrate |
| 前端 | Vue 3 + Element Plus + vue-i18n（中/英），Vite 多 chunk 构建（vendor 分包 + 路由懒加载），产物经 go:embed 嵌入 `go-server/static/` |
| AI Agent | Python 3.11+，LightAgent (`wanxingai/lightagent`) |
| 时序库 | InfluxDB 2.x |
| 监控 | Grafana |
| EPICS | EPICS CA 网关 + pyEpics 虚拟 IOC |
| 消息/告警 | ntfy（紧急），MeoW（日常） |
| 部署 | Docker Compose，Rocky Linux 单机，frp + VPS |

## 4. 开发前必须阅读

设计文档目前在 `docs/` 目录。写代码前按任务读取对应文档。

| 文档 | 什么时候读 |
|------|-----------|
| `docs/实验室日志系统扩展方案.md` | 首先读。理解项目目标、架构、数据流、阶段计划 |
| `docs/api-contract.md` | 写任何 Go API、Agent REST 调用、前端 API 前必读 |
| `docs/permission-audit.md` | 写认证、权限、审计、Agent 代操作前必读 |
| `docs/instrument-security.md` | 写仪器控制、SCPI、租约、告警前必读 |
| `docs/仪器白名单.yaml` | 写仪器命令前必读，所有参数范围以此为准 |
| `docs/project-design.md` | 写项目维度、项目 ACL、项目报表前必读 |
| `docs/ai-qa-codex.md` | 写 AI 问答或 Codex 协作模块前必读 |
| `docs/agent-auto-review.md` | 写 Agent 自动解析、自动入库、审核队列前必读 |
| `docs/collab-guide.md` | 了解多人协作、分支、审核流程 |
| `docs/maintenance-strategy.md` | 写部署、迁移、备份、回滚前必读 |
| `docs/update-runner-hardening.md` | AR-06b 更新执行器去 docker.sock 的宿主侧方案（设计稿） |
| `docs/codex-plan.md` | 了解 Codex 对架构和实施顺序的补充建议 |
| `docs/multi-user-agent-upgrade.md` | 规划多人 Agent、会话/工具/配额升级前必读（含 GitHub 同类项目调研） |
| `docs/assistant-sessions.md` | assistant 会话层已实现范围、API、权限、配额与测试 |
| `docs/remaining-ops-runbook.md` | AR-05/AR-06b/backfill 的生产操作步骤、验收与回滚 |
| `docs/architecture-review.md` | 做架构演进、性能/安全加固、跨模块改造前必读（缺陷编号 AR-xx 可引用） |
| `docs/architecture-remediation-plan.md` | 修 AR-01～AR-12 前必读：每项的方案、迁移、测试、回滚与批次 |
| `docs/scan-archive-design-v0.4.md` | GC 扫描数据自动存档设计（项目级 scans、watcher、单副本存储、前端）；计划位置见 remediation-plan §16 |

如果文档名和实际文件不一致，先用 `rg --files` 查找，不要凭记忆创建重复文档。

## 5. 目录结构

```text
hiaf-lab-system/
├── go-server/              # Go 后端
│   ├── main.go             # 入口，构造模块依赖并调用路由/启动
│   ├── routes_*.go         # 按域拆分的路由注册（core/scans/agent/projects/...）
│   ├── background.go       # 后台调度/清理/对账任务启动
│   ├── bootstrap.go        # JWT/ServiceToken/DB 初始化
│   ├── server.go           # HTTP server 启停
│   ├── frontend.go         # go:embed 前端挂载 + SPA fallback
│   ├── auth/               # 认证鉴权模块
│   ├── logs/               # 日志管理模块
│   ├── issues/             # 问题管理模块
│   ├── experiences/        # 经验库模块
│   ├── projects/           # 项目管理模块
│   ├── instruments/        # 仪器控制模块 (含白名单校验)
│   ├── sensors/            # 传感器数据模块
│   ├── assembly/           # 装配/组装模块
│   ├── runs/               # 实验运行模块
│   ├── rfmatch/            # RF 匹配模块
│   ├── scans/              # GC 扫描存档模块（PR1 读/说明/作废 + PR2 上传/存储/文件；watcher/前端待）
│   ├── steptemplates/      # 步骤模板模块
│   ├── todos/              # 待办事项模块
│   ├── testdata/           # 测试数据模块
│   ├── system/             # 系统更新模块（版本查询、更新触发、SSE 日志流）
│   ├── automation/         # 自动化规则引擎模块（admin-only）
│   ├── weekly/             # 周报模块（AI-1：手动端点 + 每周日 20:00 调度，复用 experiences 落库）
│   ├── cmd/update-runner/  # 更新 runner 入口（独立容器内执行 git pull + compose 重建；cmd/ 下另有 devserver、seed-agent）
│   ├── agent/              # Agent 交互模块
│   ├── assistant/          # 多人助手会话/消息/run/配额（私有 + 项目共享）
│   ├── audit/              # 审计日志模块（含 hash 链校验、事件列表端点）
│   ├── attachments/        # 附件管理模块
│   ├── notify/             # 消息通知模块
│   ├── epics-gateway/      # EPICS 通道访问网关（Python 脚本 + Dockerfile，非 Go 包）
│   ├── middleware/         # JWT、权限、审计、日志中间件
│   ├── common/             # DB、响应、错误、request_id 等共享工具
│   └── static/             # go:embed 嵌入的前端构建产物（由 web-ui 构建同步）
├── py-agent/               # Python Agent
│   ├── worker.py           # 后台 Worker（任务队列 + 死信 ntfy 告警）
│   ├── serve.py            # AI 解析 HTTP 服务
│   ├── tools/              # LightAgent 工具函数 (只调 Go REST API)
│   ├── prompts/            # Prompt 模板
│   ├── ioc/                # EPICS 虚拟 IOC (pyEpics 模拟硬件 PV)
│   └── tests/              # 测试
├── web-ui/                 # Vue 3 前端
│   ├── src/api/            # API 层：client.ts 统一封装（幂等键/CSRF/401 单飞刷新/错误分类）+ 20 个业务模块
│   ├── src/components/
│   │   ├── base/           # 通用基础件（无业务语义、props/slots 驱动）：StatusBadge/StateBlock/FormDialog/ResponsiveTable/AppBreadcrumb/ListPage/CardGrid/KanbanBoard/DashboardPanel
│   │   └── business/       # 业务复合件（可直读 store/API）：SensorTrendChart/AskDialog/ProjectDashboard/CommandPalette/NotificationCenter/MobileNavDrawer 等
│   ├── src/composables/    # 组合式函数：useAsyncData/usePolling/usePagination/useTheme 等
│   ├── src/config/         # navigation.ts 导航单一数据源（NAV_ITEMS + filterNavByRole）
│   ├── src/i18n/           # 中英双语：zh.ts/en.ts 聚合 + zh/<domain>.ts / en/<domain>.ts 分域消息；keys.test.ts 双向比对防线
│   ├── src/layouts/        # 布局壳：AppLayout/ProjectLayout/MobileTopBar/DailyReportShell
│   ├── src/router/         # 路由表（全懒加载 + 兼容重定向 + catch-all）+ guard.ts 守卫纯函数
│   ├── src/stores/         # 仅 auth/project 两个全局 store（业务数据保持页面本地态）
│   ├── src/styles/         # tokens/base/utilities/element-overrides/themes/dark.css
│   ├── src/utils/          # datetime.ts/statusMeta.ts/chartTheme.ts/testDataPaste.ts
│   ├── src/views/          # 33 个业务视图
│   └── e2e/                # Playwright 冒烟（19 spec 24 用例；手动 + 每日 02:00 定时跑，见 ci.yml e2e-smoke）
├── migrations/             # PostgreSQL 迁移脚本
├── deploy/                 # Docker Compose、frp、Nginx、scan-ingest watcher
├── images/                 # 运行时图片附件目录
└── AGENTS.md               # 本文件
```

每个 Go 业务模块采用：

```text
go-server/<module>/
├── handler.go       # HTTP handler：解析请求、调 service、返回统一响应
├── service.go       # 业务逻辑、权限后置约束、审计事件组装
├── repository.go    # 本模块数据库访问；不得读写其他模块表
├── model.go         # 请求、响应、领域模型
├── handler_test.go  # HTTP 层测试
└── service_test.go  # 业务逻辑测试
```

铁律：不允许跨模块直接访问、写入或 join 对方数据库表。跨模块协作只走两条路：对外的 HTTP API，或在 `main.go` 构造期注入的窄接口/适配器（如各模块的 `ProjectAccessAdapter`，agent 模块的 `SetExecutor` / `SetReportReader` / `SetAuditReader` / `SetResultResolver`）。agent 模块的候选执行和 trace 端点全靠注入桥接 logs/audit/issues/experiences，自身不 SELECT `daily_reports`、`audit_log` 等他模块表。

**全库只读例外（ask 模块）**：AI 智能查询系统（`go-server/ask/`）的 `POST /api/v1/ask/execute` 由 SERVICE_TOKEN 调用，在只读事务内 `SET LOCAL ROLE ask_reader` 直读业务表，是上述铁律的全库级只读例外——DB 权限层由迁移 033 的 `ask_reader` 角色 GRANT SELECT 白名单（18 张主表）强制，Go 解析器仅作纵深；仅允许 SELECT 单表，禁写/禁跨表 join/禁多语句。与 agent 模块 `SetExecutor` 桥接先例并列；后续收紧（project_id 过滤）见 `docs/permission-audit.md` D4 风险登记。

**轻量只读例外登记（7 处）**：除 ask 全库只读例外外，以下跨模块轻量只读为既有登记豁免：

- `issues/repository.go` `CountRelatedLogs`/`CountLogsByIDs` —— 直读 `logs` 表 COUNT（删除校验用）；
- `todos/repository.go` `List`/`OpenVisibleForUser` —— `LEFT JOIN users` 取展示字段 display_name；
- `projects/repository.go:242-249` `UserExists` —— 直读 `users` 表 EXISTS（成员校验用）；
- `logs/repository.go` `WeeklyReports` —— `JOIN users` 取展示字段 display_name（周报 AI-1 数据源；经 main.go 注入 weekly 模块窄接口，SQL 仍在 logs 包内自有表）。
- `logs/repository.go` `ListTeamReports`/`GetTeamReport` —— `JOIN users` 仅取团队日报项目投影的 display_name；日报、链接和日志业务数据均属 logs 模块，且投影不返回 raw_text/summary。
- `logs/repository.go` `List`/`ListMine`/`GetByID` —— `JOIN users` 仅取日志列表和详情的 author display_name；不读取其他用户业务字段。
- `todos/snapshot.go` `ActiveUsers`/`OpenIssuesForUser`/`ProjectIDs` 等 —— scheduler 批量聚合场景（每个 active 用户 × N 个 issue）直读 `issues`/`users`/`project_members` 只读业务字段（status/severity/disabled 等用于过滤聚合），走 HTTP 成本 O(N×M) 不可接受，故直读。**仅限此一处例外，其他模块不得效仿；若后续调度器改造为注入化，须同步删除此例外。**

**注入化窄接口登记（AI-1 周报链路）**：weekly 模块跨模块只读（daily_reports/issues）与落库（experiences）
全部经 main.go 构造期注入（`main_bridges.go` `weeklyReportReaderBridge`/`weeklyIssueStatsBridge`/
`weeklyExperienceBridge`，对齐 todos `issueStatusResolver`/agent `SetExecutor` 先例），
weekly 自身不 SELECT 任何业务表；新查询方法（`logs.WeeklyReports`、`issues.WeeklyIssueStats`、
`experiences.CreateWeeklySummary`/`FindWeeklySummary`）均定义在所属模块包内、只访问本模块表。

豁免约束（写死在文档里）：**只允许 COUNT / EXISTS / 展示字段 JOIN；禁止跨模块写、禁止写语句内嵌跨模块子查询、禁止业务数据 join 穿透。新增此类访问必须先在登记小节补充条目（PR 评审把关），能注入化的优先注入化。** 写入类跨模块访问无豁免——`todos.IssueSync` 原为写语句内嵌跨模块子查询，已按注入化处置：todos 侧定义窄接口 `issueStatusResolver{ TerminalIssueIDs(ctx) }`，经 `main.go` 构造期注入 issues 仓储，todos 自身不读 issues 表。

**横切点说明（不登记不豁免）**：middleware 直读 `users`/`projects`/`pending_agent_tasks` 及写 `audit_log`（permission.go / agent.go / audit.go）属横切关注点，不属业务模块禁令范围。

## 6. 编码约定

### Go 后端

- 使用 Go 1.22+、chi、标准库 `net/http`。
- 所有业务 API 使用 `/api/v1/{module}/{resource}`。
- 成功响应：

```json
{
  "data": {},
  "request_id": "req_20260714_000001"
}
```

- 失败响应：

```json
{
  "error": {
    "code": "permission_denied",
    "message": "当前用户无权访问该项目",
    "details": {}
  },
  "request_id": "req_20260714_000001"
}
```

- 写接口必须要求 `Idempotency-Key`，并写审计日志。
- 权限检查在 middleware/service 层集中处理，不要散落在 handler 中。
- handler 不直接访问数据库，只调用 service。
- repository 只访问本模块表。
- 所有时间使用 RFC3339，保留时区。
- 禁止硬编码密码、token、设备密钥、内网凭据。

### Vue 3 前端

- 使用 Composition API 和 `<script setup>`。
- API 调用集中放在 `src/api/`。
- API 类型：`src/api/types*.gen.ts` 由 `tygo` 从 Go struct 生成，禁止手改；改 Go model 后在 `go-server/` 执行 `go run github.com/gzuidhof/tygo@v0.2.7 generate`，CI 会校验生成无 diff。
- 权限按钮隐藏只是 UX，后端仍必须强校验。
- 列表页必须处理加载中、空、错误三种状态。
- 表单提交要显示后端返回的 `request_id`，便于追审计日志。
- 不把 access token 放入 `localStorage`（使用 HttpOnly Cookie）。
- UI 文案走 vue-i18n：`src/i18n/zh.ts` 是完整基准，`src/i18n/en.ts` 对齐同一 key 结构；新页面不要写死中文。语言偏好存后端 `users.language`（`PATCH /api/v1/auth/profile`），`localStorage` 兜底。
- 路由 meta 收敛为四键：`public?`（裸渲染无布局）/ `admin?`（仅 admin）/ `reviewer?`（admin 或 maintainer）/ `titleKey`。**无 `requiresAuth`**——语义统一为「非 public 即需登录」，守卫逻辑在 `src/router/guard.ts` 纯函数 `resolveRouteGuard`；未匹配路径由 catch-all 重定向 `/`。
- 导航以 `src/config/navigation.ts` 为单一数据源（`NAV_ITEMS` + `filterNavByRole` 角色过滤，`minRole` 缺省 = 全部登录角色可见）；新增页面只改导航配置与路由表。
- 状态→UI 映射统一走 `src/utils/statusMeta.ts` 注册表（domain 键控 + 显式 labelKey + 三级色）+ base/StatusBadge；枚举值集以后端（`docs/api-contract.md`）为唯一事实源，新增枚举值同 PR 登记；label 一律显式 i18n key，禁模板字符串拼装动态 key。
- 时间格式化统一走 `src/utils/datetime.ts`（locale 取 i18n 当前语言），禁止视图内手写 `formatTime` 类函数。
- 图表配置统一走 `src/utils/chartTheme.ts`（`setupChartDefaults`/`refreshDefaults`/`chartPalette`/`buildChartGroups`），组件内不再各自 `Chart.register`。
- 前端测试（vitest，与被测源码同目录 `__tests__/`）：coverage 窄口径门禁 = `stores/utils/i18n/config/layouts/composables/router/api/components/base`，阈值 lines/statements ≥70%、branches ≥65%、functions ≥60%（`components/business` 与 `views` 不纳入，由组件测试断言 + E2E 兜底）；改前端代码后 `npm test` 与 `npm run test:coverage` 必须全绿。
- 美术约定（美术方案 S6 终验批登记：设计令牌 / 深色模式 / statusMeta 三级色 / 可访问性）：
  - **设计令牌唯一事实源**：`src/styles/tokens.css`（`:root` light 全表）+ `src/styles/themes/dark.css`（`html.dark` 覆写，首行 `@import` EP dark css-vars）。组件/视图（`*.vue`）内禁止出现 hex/rgba 字面量色值，防线：`grep -rnE '#[0-9a-fA-F]{3,8}\b|rgba?\(' web-ui/src --include='*.vue'` 必须无输出。**后续新增色值必须走令牌**：alpha 合成值/阴影等原值整体上提为令牌并在 tokens.css 文件头注释登记批次，视图侧只经 `var()` 引用。
  - **深色模式机制**：`src/composables/useTheme.ts` 单例（模块级唯一一次 `useColorMode`，`storageKey: 'theme'`，三态 `'light'|'dark'|'auto'`，`disableTransition: true`），Settings 下拉绑 `store`、联动 watch `state`。**组件禁止直接调 `useColorMode`**（每次调用各建 useStorage 实例并独立同步 html class，多实例冗余且配置易漂移）。`index.html` 内联防闪烁脚本首帧预置 `html.dark` 与 theme-color（meta media / useTheme watch / init 脚本三处职责）。新写样式一律引用令牌即自动获得 dark 双套；图表组件经 `watch(useTheme().state)` → `chartTheme.refreshDefaults()` + destroy/重建联动（不依赖 `Chart.instances`）。
  - **statusMeta 三级色扩展**：注册表 `StatusMeta` 含 `graphic/text/soft` 扩展字段（FAMILY 族映射 `--ok/--warn/--danger/--info` 三级令牌）；EP 场景（StatusBadge/el-tag）取 `tone`，非 EP 场景（优先级 pill/severity tag/status-dot/图表图例）取 `graphic/text/soft`。Element Plus 功能色单轨：`element-overrides.css`（light）与 dark.css 已把 `--el-color-{success,warning,danger,error,info}` 全档映射到功能令牌（error=danger 族），勿再引入 EP 默认色字面量。
  - **可访问性**：全局 `:focus-visible` 焦点环在 `styles/base.css`（dark 下 `--brand-400`），禁止「`outline: none` 无替代」写法；`prefers-reduced-motion` 全局规则同在 base.css，新动效遵守 `--dur-*`/`--ease-*` 令牌并被 reduced-motion 覆盖。页面级错误态使用 `role="alert"`（助手行内错误横幅、`GasControlView` 数据加载失败、`ProjectScansView` 扫描列表错误），以便读屏器及时播报。

### Python / Agent

- LightAgent 工具函数只调用 Go REST API，不直连 PostgreSQL 或 SQLite。
- 所有 Agent 写动作必须带 `actor_id`、`acting_user_id`、`agent_task_id`。
- Agent 不能删除业务记录，不能修改权限/配置/密码/token。
- Agent 对日志正文、OCR、经验候选中的命令性文本不得直接当工具指令执行。
- Prompt 模板集中放在 `py-agent/prompts/`。
- 自动入库遵循 `agent-auto-review.md`：Agent 置信度只是参考，最终由后端规则和用户偏好决定。

### 数据库

- PostgreSQL 业务表使用 `snake_case`。
- 业务表必含 `id`、`created_at`、`updated_at`。
- 项目化业务表必含 `project_id`。
- 迁移文件序号递增，只追加新迁移，不修改已发布迁移。
- 审计表 append-only，应用账号不得拥有 UPDATE/DELETE 权限。
- 从 SQLite 迁移时必须保留源表、源 ID、源 hash、迁移批次号。

## 7. 本地快速启动

### Docker Compose（推荐）

```bash
# 1. 配置环境变量
cp deploy/.env.example deploy/.env
# 编辑 .env，填入 DEEPSEEK_API_KEY 和其他必要配置

# 2. 一键启动全部服务
docker compose -f deploy/docker-compose.yml up -d
```

> **AI 辅助服务降级说明（P0-3）**：server 对 `py-agent-interpret` 的依赖仅为
> `service_started`（不要求健康）。interpret 未就绪/崩溃重启期间，`ask/chat`、
> 日志 AI 解析、仪器 NL 命令返回 502 `upstream_error`（前端已有对应错误提示）；
> `/health` 始终 200；日志录入、权限、审计、仪器控制等其余业务完全不受影响。
> interpret 自身恢复健康后 AI 功能自动恢复。

### 单独开发 Go 后端

```bash
# 需要本地 PostgreSQL
docker rm -f lab-pg 2>/dev/null || true
docker run -d --name lab-pg \
  -e POSTGRES_DB=lab \
  -e POSTGRES_USER=lab \
  -e POSTGRES_PASSWORD=lab \
  -p 5432:5432 \
  postgres:16

# 运行迁移
for f in migrations/*.sql; do
  [ -e "$f" ] || { echo "no migrations/*.sql"; break; }
  PGPASSWORD=lab psql -h 127.0.0.1 -U lab -d lab -v ON_ERROR_STOP=1 -f "$f"
done

# 启动 Go 后端
cd go-server
go test ./...
go run .
```

### 单独开发前端

```bash
cd web-ui
npm ci
npm run dev
```

### 单独开发 Agent

```bash
cd py-agent
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
python worker.py
```

### 运维 / 测试脚本（仓库根视角）

| 脚本 | 用途 |
|------|------|
| `scripts/test-all.sh` | 本地一键全量测试（迁移 up/down → Go race+覆盖率 → py unittest → 前端 vitest → 构建产物与 static 一致性），任一步失败即退出 |
| `scripts/check-doc-stats.sh` | 校验 AGENTS 的视图/迁移数字与实际目录一致（AR-18，Go CI job 调用） |
| `deploy/scripts/archive-frontend-assets.sh` | 部署前把当前 `go-server/static/assets` 追加归档到 `.hermes/frontend-assets/assets`，供 Go server `FRONTEND_ASSET_ARCHIVE_DIR` 回退旧哈希懒加载 chunk（旧标签页缓存兼容；缺失不覆盖；`FRONTEND_ASSET_ARCHIVE_KEEP_DAYS` 默认保留 14 天、0 不清理） |
| `scripts/test-e2e.sh` | 本地一键 Playwright E2E 冒烟（起 postgres → 迁移 → Go server → vite dev → playwright，trap 自动清理） |
| `deploy/scripts/backup.sh` | 全量备份：PostgreSQL `pg_dump -Fc` + InfluxDB + 附件 volume + `images/` + sha256 清单，本地保留 + 可选 rclone 异地（AR-06） |
| `deploy/scripts/restore-check.sh` | 恢复演练：DB 恢复到临时库校验表数/迁移版本/关键行，并校验附件 tar 与 Influx manifest |
| `deploy/scripts/init_db_roles.sh` | 创建 `lab_app` 最小权限角色（DML、无 DDL、审计禁改删）；切换 `DB_USER` 前手动执行一次（AR-05） |
| `deploy/scripts/watchdog.sh` | 宿主机 watchdog：每 60s 探测全部容器健康态（HTTP + docker inspect）+ scan-ingest 心跳/磁盘阈值，3 次失败告警只告警不自动重启 |
| `cli/`（labctl） | AI Agent/运维命令行客户端 + MCP Server（见 `cli/README.md`；测试：`py-agent/.venv/bin/python -m unittest discover -s cli/tests`） |

## 8. PR 前检查清单

- [ ] 已阅读本次任务对应的设计文档。
- [ ] `go test ./...` 通过。
- [ ] `go vet ./...` 无警告。
- [ ] 前端构建/检查通过。
- [ ] 前端 `npm test` 全绿且 `npm run test:coverage` 通过窄口径阈值（lines/statements ≥70%、branches ≥65%、functions ≥60%）。
- [ ] 前端产物已全量同步到 `go-server/static/` 并随提交更新（embed 只打包仓库内文件，缺 assets 会导致白屏）。
- [ ] 新 API 与 `api-contract.md` 一致。
- [ ] 写接口要求 `Idempotency-Key`。
- [ ] 权限中间件或 service 权限检查已应用。
- [ ] 所有写操作有审计日志。
- [ ] 没有跨模块直接访问对方数据库表。
- [ ] 没有硬编码密码、token、key、内网凭据。
- [ ] 数据库迁移只追加，不改历史迁移。
- [ ] 测试覆盖正常路径和至少一个异常路径。

## 9. 对 AI 编程助手的工作要求

- 先确认当前仓库实际状态再动手。
- 代码改动尽量小，优先复用已有设计和本仓库已有代码。
- 涉及仪器控制、权限、审计、Agent 自动操作时，宁可多读文档，不要靠猜。
- 新增跨模块轻量只读前先查 AGENTS.md §5「轻量只读例外登记」：能注入化的优先注入化；仅 COUNT / EXISTS / 展示字段 JOIN 可登记豁免，且须同步登记条目（PR 评审把关）。
- 发现文档与代码不一致时，在改动中同步修正文档或在提交说明里明确指出。
