<template>
  <div class="page">
    <div class="toolbar">
      <div class="title-block">
        <h2>{{ ui.pageTitle }}</h2>
        <p class="muted">{{ ui.pageSubtitle }}</p>
      </div>
    </div>

    <div class="manual-layout">
      <nav class="panel toc" :aria-label="ui.tocLabel">
        <a
          v-for="(s, i) in sections"
          :key="s.id"
          class="toc-chip"
          :href="'#' + s.id"
          @click.prevent="scrollTo(s.id)"
        >
          <span class="toc-num">{{ i + 1 }}</span>
          <span>{{ s.title[lang] }}</span>
        </a>
      </nav>

      <div class="manual-content">
      <section v-for="(s, i) in sections" :id="s.id" :key="s.id" class="panel manual-section">
      <header class="section-head">
        <span class="section-num">{{ i + 1 }}</span>
        <h3>{{ s.title[lang] }}</h3>
      </header>
      <p class="purpose">
        <span class="purpose-label">{{ ui.purposeLabel }}</span>
        {{ s.purpose[lang] }}
      </p>
      <div class="section-cols">
        <div class="col">
          <h4>{{ ui.usageLabel }}</h4>
          <ul class="line-list">
            <li v-for="(line, j) in s.usage[lang]" :key="j">{{ line }}</li>
          </ul>
        </div>
        <div v-if="s.tips" class="col">
          <h4>{{ ui.tipsLabel }}</h4>
          <ul class="line-list tips">
            <li v-for="(line, j) in s.tips[lang]" :key="j">{{ line }}</li>
          </ul>
        </div>
      </div>
      </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

type Lang = 'zh' | 'en'

interface ManualSection {
  id: string
  title: Record<Lang, string>
  purpose: Record<Lang, string>
  usage: Record<Lang, string[]>
  tips?: Record<Lang, string[]>
}

const { locale } = useI18n()
const lang = computed<Lang>(() => (locale.value.toLowerCase().startsWith('zh') ? 'zh' : 'en'))

const ui = computed(() =>
  lang.value === 'zh'
    ? {
        pageTitle: '系统手册',
        pageSubtitle: 'HIAF 低温气体靶实验室日志管理系统 · 面向实验人员的使用说明',
        tocLabel: '目录',
        purposeLabel: '用途',
        usageLabel: '怎么用',
        tipsLabel: '关键操作与提示'
      }
    : {
        pageTitle: 'User Manual',
        pageSubtitle: 'HIAF Gas-Cell Lab Log System · A guide for experimenters',
        tocLabel: 'Contents',
        purposeLabel: 'Purpose',
        usageLabel: 'How to use',
        tipsLabel: 'Key operations & tips'
      }
)

function scrollTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

const sections: ManualSection[] = [
  {
    id: 'account',
    title: { zh: '登录与账号', en: 'Login & Account' },
    purpose: {
      zh: '系统所有页面都需要登录后才能访问，所有操作都会记入审计日志。',
      en: 'Every page requires a logged-in account, and every action is recorded in the audit log.'
    },
    usage: {
      zh: [
        '打开系统地址，在登录页输入用户名和密码。',
        '没有账号时，在登录页点「注册」：用户名 2–32 个字符，密码至少 8 位且两次输入一致；注册成功后自动登录。',
        '首次登录（或管理员重置密码后）系统会强制要求先修改密码，改完才能进入其他页面。',
        '退出登录：点击左侧栏底部的用户卡片，选择「退出登录」。'
      ],
      en: [
        'Open the system URL and sign in with your username and password.',
        'No account yet? Use "Register" on the login page: username 2–32 characters, password at least 8 characters entered twice; you are signed in automatically after registering.',
        'On first login (or after an admin resets your password) you are forced to change your password before any other page becomes accessible.',
        'To log out, click the user card at the bottom of the left sidebar and choose "Log out".'
      ]
    },
    tips: {
      zh: [
        '忘记密码请联系管理员在「用户管理」中重置，会得到一个临时密码并再次被要求改密。',
        '界面语言偏好保存在账号里，换设备登录也会跟随。'
      ],
      en: [
        'Forgot your password? Ask an admin to reset it in "User Management" — you will get a temporary password and be asked to change it again.',
        'Your UI language preference is stored on your account and follows you across devices.'
      ]
    }
  },
  {
    id: 'roles',
    title: { zh: '角色与权限', en: 'Roles & Permissions' },
    purpose: {
      zh: '权限分两层：全局角色决定系统级功能，项目内角色决定你在单个项目里能做什么。',
      en: 'Permissions come in two layers: a global role for system-level features, and a per-project role for what you can do inside a project.'
    },
    usage: {
      zh: [
        '全局角色：viewer（只读）只能浏览；member 可参与项目业务；maintainer 额外负责 AI 候选审核、仪器命令执行和气压控制；admin 再额外拥有用户管理、系统更新等全部权限。',
        '另有 agent 角色是 AI 服务的内部账号，不出现在用户管理页，也不能被分配。',
        '项目内角色：viewer 只读；member 可写日志、问题、经验；maintainer 可改他人日志、审核发布经验、推进项目阶段；owner 额外管理项目成员。',
        '前端隐藏按钮只是体验优化，后端对每个接口都有强校验。'
      ],
      en: [
        'Global roles: viewer is read-only; member takes part in project work; maintainer additionally reviews AI candidates, executes instrument commands and operates gas control; admin has everything else, including user management and system updates.',
        'A fifth role, agent, is an internal account for the AI service. It never appears in user management and cannot be assigned.',
        'Project roles: viewer is read-only; member can write logs, issues and experiences; maintainer can edit others\' logs, publish experiences and advance the project stage; owner additionally manages project members.',
        'Buttons hidden in the UI are only a convenience — the backend enforces every permission check.'
      ]
    },
    tips: {
      zh: [
        '没有独立的 reviewer 角色：AI 候选审核权限属于 admin 和 maintainer。',
        '需要调整权限请联系 admin 在「用户管理」中修改角色。'
      ],
      en: [
        'There is no separate reviewer role: AI candidate review belongs to admin and maintainer.',
        'Ask an admin to change your role in "User Management" if you need more access.'
      ]
    }
  },
  {
    id: 'dashboard',
    title: { zh: '仪表盘', en: 'Dashboard' },
    purpose: {
      zh: '登录后的首页，一屏汇总今日待办、设备在线状态和团队日报动态。',
      en: 'The landing page after login: today\'s todos, device online status and team daily reports at a glance.'
    },
    usage: {
      zh: [
        '今日待办：勾选完成、点「推迟」挪到明天；底部输入框可直接手动添加，或用「智能解析」输入一段自然语言让 AI 拆成待办（解析结果确认后才入库）。',
        '设备状态：仪器卡片显示在线状态（点击进入测量仪器页），气压控制卡片显示运行状态和 A1 气压（点击进入气压控制页），角标显示在线数/总数。',
        '综合简报：最近 7 天每天的日报人数与摘要，点卡片可联动右侧查看当天。',
        '团队成员日报：默认显示昨天，可左右翻日期或用日期选择器，点成员卡片进入日报详情。'
      ],
      en: [
        'Today\'s todos: check items off, or postpone them to tomorrow. Add items manually in the input row, or use the smart-parse box to let AI turn a sentence into todos (added only after your confirmation).',
        'Device status: the instrument card shows online state (click to open Instruments), the gas control card shows running state and the A1 pressure (click to open Gas Control); a badge shows online/total counts.',
        'Digest: the last 7 days with report counts and summaries; clicking a day links the member list to that date.',
        'Team daily reports: defaults to yesterday, with date navigation; click a member card to open the full report.'
      ]
    },
    tips: {
      zh: ['各区块独立加载，某一区块加载失败不影响其他区块。'],
      en: ['Each block loads independently — a failure in one does not affect the others.']
    }
  },
  {
    id: 'projects',
    title: { zh: '项目', en: 'Projects' },
    purpose: {
      zh: '项目是所有业务数据的组织单元：问题、实验批次、测试数据、RF 匹配、装配都挂在项目下。',
      en: 'Projects are the organizing unit for all business data: issues, experiment runs, test data, RF matching and assembly all live under a project.'
    },
    usage: {
      zh: [
        '项目页列出你有权限的项目，点项目进入项目工作区。',
        '非 viewer 可点「新建项目」，填写 code、名称、简称、描述。',
        '项目工作区顶部有 6 个页签：总览、问题、实验运行、测试数据、RF 匹配、装配。',
        '总览页显示项目阶段（draft 草稿 → active 进行 → completed 完成 → archived 归档）、项目成员、最近日志和最近问题。',
        '阶段前进（激活 / 完成 / 归档）在总览页操作；标记完成时若仍有未解决问题会弹出警告，确认后继续。阶段回退（停用 / 重开）仅 admin 可见。'
      ],
      en: [
        'The Projects page lists the projects you can access; click one to enter its workspace.',
        'Anyone except viewer can use "New Project" with a code, name, short name and description.',
        'The project workspace has six tabs: Overview, Issues, Experiment Runs, Test Data, RF Matching and Assembly.',
        'The overview shows the project stage (draft → active → completed → archived), members, recent logs and recent issues.',
        'Advance the stage (activate / complete / archive) from the overview; completing with unresolved issues pops up a warning you can confirm to proceed. Rolling a stage back (deactivate / reopen) is admin-only.'
      ]
    },
    tips: {
      zh: ['项目内能看到什么、能改什么，由你的项目内角色决定。'],
      en: ['What you can see and change inside a project depends on your project role.']
    }
  },
  {
    id: 'daily-report',
    title: { zh: '日报', en: 'Daily Reports' },
    purpose: {
      zh: '每日工作记录入口。提交后 AI 会自动解析原文，产出结构化工作记录和问题候选。',
      en: 'Where you file your daily work. After submission, AI parses the raw text into structured log entries and issue candidates.'
    },
    usage: {
      zh: [
        '「今日录入」页签：在原文框写今天的原始记录，点「保存原文」落盘。',
        '点「AI 整理」：AI 把原文解析成结构化工作记录草稿（分类、所属项目、发生时间、内容）。草稿行可直接编辑，逐条「确认」入库或「移除」。AI 也可能返回反问（clarify）或拒绝（rejected），按提示补充原文后重试。',
        '也可以「添加日志」手动新建工作记录；已入库的草稿记录可再编辑、确认。',
        '支持给日报添加图片 / PDF 附件。',
        '点「提交日报」完成当天提交（viewer 无此按钮）。提交后 AI 会在后台解析问题候选，进入「AI 候选审核」队列。',
        '「历史查询」页签：按日期、状态、关键词检索日报，点行进入只读详情页。'
      ],
      en: [
        'The "Today" tab: write your raw notes in the text box and click "Save raw text".',
        'Click "AI organize": AI turns the raw text into structured draft entries (category, project, time, content). Draft rows are editable — confirm them one by one to store, or remove them. AI may also ask a clarifying question (clarify) or reject the input; follow the hint and retry.',
        'You can also add entries manually; stored draft entries can be edited and confirmed.',
        'Images and PDFs can be attached to the report.',
        'Click "Submit report" to file the day (not available to viewer). After submission, AI parses issue candidates in the background into the AI review queue.',
        'The "History" tab: search reports by date, status or keyword; click a row for the read-only detail page.'
      ]
    },
    tips: {
      zh: [
        '提交时有 7 项硬性校验，任一不满足直接失败：非本人报告、已提交过、原文为空、没有任何工作记录、存在未关联项目的记录、存在已作废记录、对记录所属项目无读权限。',
        '另有 4 种警告默认阻塞、可「忽略并提交」：工作记录仍是草稿（log_still_draft）、记录日期与日报日期不一致（date_mismatch）、原文有内容未匹配到工作记录（raw_text_without_matching_log）、摘要为空（summary_empty）。强制提交后日报质量标记为 warnings。',
        'AI 整理的草稿只存在浏览器内存里，刷新页面会丢失，记得先确认入库。'
      ],
      en: [
        'Submission has 7 hard checks that fail outright: not your own report, already submitted, empty raw text, no work entries, entries without a project, voided entries, or no read permission on an entry\'s project.',
        'Four warnings block by default but can be overridden with "submit anyway": entries still in draft (log_still_draft), entry date differing from report date (date_mismatch), raw text not matched by any entry (raw_text_without_matching_log), empty summary (summary_empty). A forced submission is quality-marked as warnings.',
        'AI-organized drafts live only in browser memory — confirm them before refreshing the page.'
      ]
    }
  },
  {
    id: 'issues',
    title: { zh: '问题', en: 'Issues' },
    purpose: {
      zh: '项目内的问题跟踪看板，记录从发现到关闭的全过程。',
      en: 'The per-project issue board, tracking each issue from discovery to closure.'
    },
    usage: {
      zh: [
        '看板四列：open（待处理）→ in_progress（处理中）→ resolved（已解决）→ closed（已关闭），每列顶部有计数。',
        '新建问题：标题、严重程度（low / medium / high / critical）、描述。',
        '点卡片打开详情抽屉：查看描述、发表评论、流转状态；流转时填写的「原因」会自动作为一条评论保存。',
        '问题可与实验批次、工作记录相关联。'
      ],
      en: [
        'Four columns: open → in_progress → resolved → closed, each with a counter.',
        'Create an issue with a title, severity (low / medium / high / critical) and description.',
        'Click a card to open the detail drawer: read the description, post comments, transition the status. The reason you enter on a transition is automatically saved as a comment.',
        'Issues can be linked to experiment runs and log entries.'
      ]
    },
    tips: {
      zh: [
        '带黄色「AI」标签的问题来自 AI 候选审核通过后自动创建。',
        '问题被解决 / 关闭后，关联的待办会在每晚 23:00 的同步中自动取消。'
      ],
      en: [
        'Issues with a yellow "AI" tag were created automatically after an AI candidate was approved.',
        'When an issue is resolved or closed, its linked todos are cancelled automatically in the 23:00 sync.'
      ]
    }
  },
  {
    id: 'runs',
    title: { zh: '实验批次', en: 'Experiment Runs' },
    purpose: {
      zh: '一次实验运行（降温、回温、稳态、测试）的批次化管理，含步骤执行与数据关联。',
      en: 'Manages an experiment run (cooldown, warmup, steady state, test) with steps and linked data.'
    },
    usage: {
      zh: [
        '列表页按状态或 campaign 筛选；新建批次可设置类型（cooldown 降温 / warmup 回温 / steady_state 稳态 / test 测试）、气体（He / Ar / Xe）、关联设备（rf_carpet / rfq / qpig）、目标温度、气压范围等。',
        '详情页有 4 个页签：概览（元数据 + 状态时间线）、实验步骤、关联日报、关联测试数据。',
        '批次状态机：planned → active → paused → completed / aborted，头部按钮按当前状态给出可用操作，危险操作有确认框。',
        '步骤有自己的状态机（planned / in_progress / paused / completed / skipped / cancelled），可手动新建、删除，也可从模板导入或 AI 生成。',
        'AI 生成步骤：输入自然语言描述（≤4000 字），AI 返回 1–30 步候选，可编辑后选择「直接应用」到批次、「保存模板」或「保存并应用」；AI 也可能先反问澄清。',
        '关联日报页签可把批次与某天的日报关联或解绑。'
      ],
      en: [
        'Filter the list by status or campaign. A new run takes a type (cooldown / warmup / steady_state / test), gas (He / Ar / Xe), devices (rf_carpet / rfq / qpig), target temperature, pressure range and more.',
        'The detail page has four tabs: overview (metadata + status timeline), steps, linked daily reports and linked test data.',
        'Run state machine: planned → active → paused → completed / aborted; the header offers the actions valid for the current state, with confirmations for destructive ones.',
        'Steps have their own state machine (planned / in_progress / paused / completed / skipped / cancelled). Create or delete them manually, import from a template, or generate with AI.',
        'AI step generation: describe the plan in natural language (≤4000 chars); AI returns 1–30 candidate steps you can edit, then apply directly to a run, save as a template, or both. AI may ask clarifying questions first.',
        'The linked-reports tab binds or unbinds the run to a daily report.'
      ]
    },
    tips: {
      zh: [
        '新建批次、AI 生成等写操作仅非 viewer 可用；「保存模板」仅 admin / maintainer。',
        '模板导入入口在详情页「实验步骤」页签内。'
      ],
      en: [
        'Creating runs and AI generation are unavailable to viewer; "save as template" is admin/maintainer only.',
        'Template import lives in the Steps tab of the detail page.'
      ]
    }
  },
  {
    id: 'test-data',
    title: { zh: '测试数据', en: 'Test Data' },
    purpose: {
      zh: '项目测试数据的录入、查询和趋势可视化。',
      en: 'Record, query and visualize project test data.'
    },
    usage: {
      zh: [
        '三个页签：录入、列表、图表（按测量项分组的趋势折线）。',
        '录入字段：数据类型（cryo 低温 / pressure 气压 / voltage 电压 / rf_voltage 射频电压 / efficiency 效率）、测量项、数值、单位、质量（normal / outlier / suspect）、测量时间、关联批次、备注。',
        '列表可按数据类型、质量筛选；异常数据用「标记无效」处理，记录保留但置为 invalid。',
        '图表页签对当前页数据按测量项分组绘制折线，便于快速看趋势。'
      ],
      en: [
        'Three tabs: entry form, list, and chart (trend lines grouped by measurement).',
        'Entry fields: data type (cryo / pressure / voltage / rf_voltage / efficiency), measurement, value, unit, quality (normal / outlier / suspect), measured-at time, linked run and notes.',
        'Filter the list by data type and quality. Mark bad data as invalid — the record is kept but flagged invalid.',
        'The chart tab plots the current page grouped by measurement for a quick trend view.'
      ]
    },
    tips: {
      zh: [
        '来源列区分手动录入与仪器保存：仪器测量结果可从「测量仪器」页一键保存到这里。',
        'viewer 看不到录入页签和「标记无效」按钮。'
      ],
      en: [
        'The source column distinguishes manual entries from instrument saves — measurement results can be saved here directly from the Instruments page.',
        'viewer sees neither the entry tab nor the mark-invalid button.'
      ]
    }
  },
  {
    id: 'rf-matching',
    title: { zh: 'RF 匹配', en: 'RF Matching' },
    purpose: {
      zh: '记录 RFQ、RF Carpet、QPIG 三种设备的射频匹配调试结果。',
      en: 'Records RF matching results for the RFQ, RF Carpet and QPIG devices.'
    },
    usage: {
      zh: [
        '按设备或状态（pass 通过 / adjust 待调 / fail 失败）筛选列表。',
        '新建记录必填：设备、频率（MHz，必须为正）、状态。',
        '「更多参数」折叠区可填：S11、输入 / 输出侧的频率电压功率与说明、变压器匝数、电容、变压器材料、并联电感、串联电容、测量时间、备注。',
        '记错的记录用「作废」：填写作废原因，记录变灰保留可查，不做物理删除。'
      ],
      en: [
        'Filter the list by device or status (pass / adjust / fail).',
        'Required for a new record: device, frequency (MHz, must be positive) and status.',
        'The collapsible "more parameters" area takes S11, input/output frequency, voltage, power and notes, transformer turns, capacitance, transformer material, shunt inductance, series capacitor, measured-at time and remarks.',
        'Use "Void" for mistaken records: enter a reason; the record is greyed out but kept for reference — never physically deleted.'
      ]
    },
    tips: {
      zh: ['viewer 只能浏览，不能新建或作废。'],
      en: ['viewer can browse only — no creating or voiding.']
    }
  },
  {
    id: 'assembly',
    title: { zh: '装配', en: 'Assembly' },
    purpose: {
      zh: '项目装配 / 组装流程的步骤清单管理，支持依赖与指派。',
      en: 'Step-list management for project assembly work, with dependencies and assignees.'
    },
    usage: {
      zh: [
        '新建步骤：名称、描述、依赖步骤、指派人（来自项目成员）。',
        '步骤状态机：planned → in_progress → paused → completed / skipped / cancelled；skipped 的步骤可重新开始。',
        '启动或恢复一个依赖步骤尚未完成的步骤时，会弹出强制确认框，填写原因后才放行。',
        'admin / maintainer 可拖拽调整步骤顺序（无状态筛选时）。',
        '支持 AI 生成装配步骤，也可从模板库应用模板。'
      ],
      en: [
        'Create a step with a name, description, dependency and assignee (from project members).',
        'Step state machine: planned → in_progress → paused → completed / skipped / cancelled; skipped steps can be restarted.',
        'Starting or resuming a step whose dependency is unfinished pops up an override dialog that requires a reason.',
        'admin / maintainer can drag to reorder steps (when no status filter is active).',
        'AI step generation is available, and templates can be applied from the template library.'
      ]
    },
    tips: {
      zh: ['新建、流转、删除、AI 生成对 admin / maintainer / member 开放，viewer 只读。'],
      en: ['Create, transition, delete and AI generation are open to admin / maintainer / member; viewer is read-only.']
    }
  },
  {
    id: 'step-templates',
    title: { zh: '步骤模板', en: 'Step Templates' },
    purpose: {
      zh: '把常用的装配 / 实验步骤沉淀成模板，一键复用到项目。',
      en: 'Turn commonly used assembly / experiment steps into reusable templates.'
    },
    usage: {
      zh: [
        '模板分 assembly（装配）和 experiment（实验）两类，可按类型筛选、关键词搜索。',
        '新建模板：名称、描述、1–30 个步骤（可含依赖顺序）。',
        '「应用到项目」：装配模板选项目即可；实验模板需先选项目再选目标批次。',
        '查看详情、编辑、删除：编辑和删除对 admin / maintainer 或模板创建人本人开放。'
      ],
      en: [
        'Templates come in two kinds: assembly and experiment, filterable by kind and keyword.',
        'Create a template with a name, description and 1–30 steps (optionally with dependency order).',
        '"Apply to project": assembly templates just need a project; experiment templates need a project and then a target run.',
        'View, edit, delete: editing and deletion are open to admin / maintainer or the template\'s creator.'
      ]
    },
    tips: {
      zh: [
        'AI 生成的批次 / 装配步骤也可以「保存模板」沉淀下来，列表上带「AI」标签。',
        '新建模板仅 admin / maintainer。'
      ],
      en: [
        'AI-generated run / assembly steps can be saved as templates too — they carry an "AI" tag in the list.',
        'Creating templates is admin / maintainer only.'
      ]
    }
  },
  {
    id: 'experiences',
    title: { zh: '经验库', en: 'Experiences' },
    purpose: {
      zh: '实验经验和教训的沉淀、发布与共享。',
      en: 'Capture, publish and share experiment know-how and lessons learned.'
    },
    usage: {
      zh: [
        '三列看板：candidate（候选）→ published（已发布）→ archived（已归档）。',
        '新建经验：标题、标签、内容，可关联当前项目。',
        '按关键词或标签过滤；点卡片上的标签可快速加入过滤条件。',
        '详情抽屉里可把候选经验「发布」，或把已发布经验「归档」。'
      ],
      en: [
        'Three columns: candidate → published → archived.',
        'Create an experience with a title, tags and content, optionally linked to the current project.',
        'Filter by keyword or tag; clicking a tag on a card adds it to the filter.',
        'In the detail drawer, publish a candidate or archive a published entry.'
      ]
    },
    tips: {
      zh: ['AI 候选审核通过后也可能自动产生候选经验（create_experience）。'],
      en: ['Approved AI candidates can also create candidate experiences automatically (create_experience).']
    }
  },
  {
    id: 'attachments',
    title: { zh: '附件', en: 'Attachments' },
    purpose: {
      zh: '全站文件附件中心：上传、预览、绑定业务对象、下载。',
      en: 'The central file store: upload, preview, bind to business objects, download.'
    },
    usage: {
      zh: [
        '拖拽或选择多个文件上传；上传时可同时指定绑定的业务对象（实体类型 + 实体 ID）和描述。',
        '可绑定的实体类型：装配步骤、日报、问题、日志、测试数据、实验批次、RF 匹配记录。',
        '筛选时实体类型和实体 ID 必须成对填写；都不填则列出未绑定附件。',
        '已有附件可通过「绑定」追加关联到其他业务对象；支持下载和删除。',
        '图片附件直接显示缩略图，其他类型显示文件图标。'
      ],
      en: [
        'Drag & drop or pick multiple files to upload; you can bind them to a business object (entity type + entity ID) with a description at upload time.',
        'Bindable entity types: assembly step, daily report, issue, log, test data, experiment run, RF matching record.',
        'Filtering requires entity type and entity ID as a pair; leaving both empty lists unbound attachments.',
        'Existing attachments can be bound to additional objects via "Bind"; download and delete are supported.',
        'Image attachments render as thumbnails, other types as file icons.'
      ]
    },
    tips: {
      zh: [
        'viewer 只能浏览和下载，不能上传 / 绑定 / 删除。',
        '日报录入页的「添加附件」用的是同一套附件库。'
      ],
      en: [
        'viewer can only browse and download — no upload, bind or delete.',
        'The "add attachment" button on the daily report page uses this same library.'
      ]
    }
  },
  {
    id: 'instruments',
    title: { zh: '测量仪器', en: 'Instruments' },
    purpose: {
      zh: '仪器状态监视、白名单命令执行、AI 自然语言控制与测量结果保存。',
      en: 'Instrument monitoring, whitelisted command execution, AI natural-language control and saving measurement results.'
    },
    usage: {
      zh: [
        '当前接入：Keysight E5063A 网络分析仪、Hioki IM3536 LCR 表；Keysight 33210A 函数发生器为可选部署（部署时配置了地址才会出现）。',
        '每台仪器卡片显示在线状态；展开「详情」可手动执行命令：从下拉框选命令、按提示填参数（枚举参数是下拉框、数值参数带范围限制），执行结果显示在下方「执行结果」面板。',
        '扫频类命令自动绘制曲线（如 S11 扫频），单值命令显示大数字；结果可「保存到测试数据」（选项目 / 批次 / 数据类型后入库）。',
        '「命令白名单」按钮可查看每台仪器允许的命令、描述、风险等级和参数范围。',
        'AI 对话控制：选好仪器后用自然语言描述意图（例如「扫 1 到 10 MHz 看 S11」），AI 只负责翻译成候选命令并给出解释、参数和 SCPI 预览；后端先做白名单和范围校验，你确认无误后手动点「执行」才真正下发。'
      ],
      en: [
        'Currently connected: a Keysight E5063A network analyzer and a Hioki IM3536 LCR meter; the Keysight 33210A function generator is optional and only appears when its address is configured at deploy time.',
        'Each instrument card shows its online state. Expand "Details" to run commands manually: pick a command from the dropdown, fill in parameters (enums render as dropdowns, numeric values carry range limits); results appear in the result panel below.',
        'Sweep commands plot a curve automatically (e.g. an S11 sweep); single-value commands show a large reading. Results can be saved to test data (choose project / run / data type).',
        'The "Command whitelist" button lists every allowed command with its description, risk level and parameter ranges.',
        'AI control: pick an instrument and describe the intent in natural language (e.g. "sweep 1 to 10 MHz and show S11"). AI only translates it into a candidate command with an explanation, parameters and an SCPI preview; the backend validates it against the whitelist first, and the command is sent only after you click "Execute" yourself.'
      ]
    },
    tips: {
      zh: [
        '安全机制：系统只接受白名单内的命令名，禁止任意裸 SCPI。green 只读命令直接放行；yellow 写入命令有互斥锁、超时和参数范围校验，执行前弹确认框；red 危险命令（复位、校准等）后端直接拒绝，下拉框中也不显示。',
        '手动执行命令和执行 AI 候选仅 maintainer / admin；任何登录用户都可查看状态、发起 AI 翻译和使用「紧急停止」。',
        'AI 翻译每用户每分钟限 10 次。'
      ],
      en: [
        'Safety model: only whitelisted command names are accepted — raw SCPI is forbidden. Green read-only commands run directly; yellow write commands hold a mutex lock with timeout and range validation, and ask for confirmation first; red dangerous commands (reset, calibration, etc.) are rejected by the backend and hidden from the dropdown.',
        'Manual execution and executing AI candidates require maintainer / admin; any logged-in user can view status, request AI translation and use "Emergency Stop".',
        'AI translation is rate-limited to 10 requests per user per minute.'
      ]
    }
  },
  {
    id: 'gas-control',
    title: { zh: '气压控制', en: 'Gas Control' },
    purpose: {
      zh: 'GasCell 气体系统的实时气压监视与闭环控制面板。控制回路和安全联锁运行在 IOC 上，本页面负责监视和下发设定。',
      en: 'Real-time pressure monitoring and closed-loop control for the GasCell gas system. The control loop and safety interlocks run on the IOC; this page monitors and issues setpoints.'
    },
    usage: {
      zh: [
        '6 张状态卡：A1 气压（Pa）、设定值、阀门开度（%）、控制误差、运行状态、控制周期计数；数据质量异常时显示「数据失效」。',
        '实时曲线：气压 / 设定值（左轴 Pa）与阀位（右轴 %），保留最近 120 个采样点。',
        '数据通过 SSE 实时推送，断线自动重连，丢帧自动重新拉取快照。',
        '控制面板（仅 maintainer / admin）：修改设定值（0–30000 Pa）、Kp / Ki（0–1）、启动 / 停止闭环控制；手动阀位（0–100%）仅在闭环停止时可用。',
        'A5 超压联锁触发时顶部出现红色告警；确认现场安全后可「清除联锁」。A5Max 阈值（0.01–1000 Pa）可修改，操作前有确认提示。'
      ],
      en: [
        'Six status cards: A1 pressure (Pa), setpoint, valve opening (%), control error, running state and cycle counter; bad data quality is flagged as stale.',
        'Real-time chart: pressure / setpoint (left axis, Pa) and valve position (right axis, %), keeping the last 120 samples.',
        'Data streams over SSE with automatic reconnect; a missed frame triggers a snapshot refetch.',
        'Control panel (maintainer / admin only): change setpoint (0–30000 Pa), Kp / Ki (0–1), start / stop the closed loop; manual valve position (0–100%) is available only while the loop is stopped.',
        'When the A5 over-pressure interlock trips, a red banner appears; after confirming site safety you can clear it. The A5Max threshold (0.01–1000 Pa) is editable behind a confirmation prompt.'
      ]
    },
    tips: {
      zh: [
        '所有写入都经过范围校验并回读确认；查看对所有登录用户开放，写操作仅 maintainer / admin。',
        '紧急情况下优先使用现场手段和「测量仪器」页的紧急停止。'
      ],
      en: [
        'Every write is range-validated and read back for confirmation; viewing is open to all logged-in users, writes require maintainer / admin.',
        'In an emergency, prefer on-site measures and the Emergency Stop on the Instruments page.'
      ]
    }
  },
  {
    id: 'sensors',
    title: { zh: '传感器', en: 'Sensors' },
    purpose: {
      zh: '查看 InfluxDB 中的传感器时序数据，只读页面。',
      en: 'Read-only view of sensor time series stored in InfluxDB.'
    },
    usage: {
      zh: [
        '最新读数卡片：按 measurement 过滤——pressure 气压 / vacuum 真空 / control 控制 / temperature 温度 / pump 泵。',
        '历史趋势：选择 measurement 和时间范围（1h / 6h / 24h / 7d，自动降采样），按 tag 分组绘制折线。',
        '默认每 5 秒自动刷新，可在工具栏关闭。'
      ],
      en: [
        'Latest-reading cards, filtered by measurement: pressure / vacuum / control / temperature / pump.',
        'History chart: pick a measurement and a range (1h / 6h / 24h / 7d, automatically downsampled); lines are grouped by tag.',
        'Auto-refresh every 5 seconds is on by default and can be switched off in the toolbar.'
      ]
    },
    tips: {
      zh: ['本页无写操作，所有登录用户可看。'],
      en: ['No write operations here; visible to every logged-in user.']
    }
  },
  {
    id: 'todos',
    title: { zh: '待办', en: 'Todos' },
    purpose: {
      zh: '每日待办清单：系统自动生成 + 手动补充，工作日早上推送到手机。',
      en: 'Your daily todo list: generated automatically plus manual additions, pushed to your phone on workday mornings.'
    },
    usage: {
      zh: [
        '按日期查看清单，可筛选范围（全部 / 我的 / 项目共享）和状态（待办 / 已完成 / 已取消）。',
        '操作：勾选完成、推迟到明天、编辑、删除、手动添加。',
        '四种来源标签：手动添加、来自进行中的问题、AI 每日建议（当日有效）、LLM 解析添加。',
        'ntfy 订阅：在订阅面板生成凭据并兑换，得到个人 topic 的订阅地址和账号密码，在 ntfy App 里登录订阅即可接收推送。'
      ],
      en: [
        'Browse by date; filter by scope (all / mine / shared with project) and status (open / done / cancelled).',
        'Actions: check off, postpone to tomorrow, edit, delete, add manually.',
        'Four source tags: manual, from open issues, AI daily suggestions (valid for the same day only), and LLM-parsed additions.',
        'ntfy subscription: generate a credential in the subscription panel and redeem it for your personal topic URL and account; sign in with the ntfy app to receive pushes.'
      ]
    },
    tips: {
      zh: [
        '每晚 23:00（次日为工作日时）系统自动为每人生成明日待办：未关闭问题按严重度取前 8 条；只有当天存在非空日报时，AI 才结合该日报补充至多 4 条当日有效的建议（与在途待办、近 14 天 AI 建议自动去重）。',
        '每天 08:30 把手工、issue、LLM 解析等非 AI 每日建议的未完成待办顺延到今天；前一日未处理的 AI 每日建议过期作废（变为已取消、留在原日，不再顺延）；用户当天主动「推迟」的 AI 建议可延至次日；工作日 09:00 通过 ntfy 推送今日清单。',
        '推迟 / 编辑 / 删除仅限待办创建者本人；勾选完成不限本人。'
      ],
      en: [
        'At 23:00 every night (when the next day is a workday) the system generates tomorrow\'s todos per user: up to 8 open issues ordered by severity; only when that day has a non-empty report does AI add up to 4 same-day-valid suggestions from that report (deduplicated against open todos and the last 14 days of AI suggestions).',
        'At 08:30 unfinished manual, issue and LLM-parsed todos roll over to today; unhandled AI daily suggestions from the previous day expire (cancelled, kept on their original date, no longer rolled over); AI items the user explicitly postpones during the day may carry to the next day. At 09:00 on workdays the list is pushed via ntfy.',
        'Postpone / edit / delete are limited to the todo\'s creator; checking off is not.'
      ]
    }
  },
  {
    id: 'agent-candidates',
    title: { zh: 'AI 候选审核', en: 'AI Candidate Review' },
    purpose: {
      zh: 'AI 从日报等内容自动解析出的候选动作队列，人工审核通过后才会真正写入系统。',
      en: 'The queue of actions AI parsed out of daily reports and similar content — nothing is written until a human approves it.'
    },
    usage: {
      zh: [
        '三种候选动作：创建问题（create_issue）、给问题加评论（add_comment）、创建经验（create_experience）。',
        '按状态筛选：待审核 / 已通过 / 已驳回 / 已执行 / 执行失败。',
        '点「通过」：确认后后端立即执行对应动作，成功则状态变为已执行，失败变为执行失败（详情里可看错误信息）。',
        '点「驳回」：必须填写驳回原因。',
        '详情抽屉显示置信度、prompt 版本、疑似重复提示、来源日报链接和原始 payload。'
      ],
      en: [
        'Three candidate action types: create an issue (create_issue), comment on an issue (add_comment), create an experience (create_experience).',
        'Filter by status: pending / approved / rejected / executed / execution failed.',
        '"Approve": after confirmation the backend executes the action immediately — the status becomes executed on success, or execution failed with the error visible in the details.',
        '"Reject": a rejection reason is required.',
        'The detail drawer shows the confidence score, prompt version, possible-duplicate hint, a link to the source report and the raw payload.'
      ]
    },
    tips: {
      zh: [
        '仅 admin 和 maintainer 可访问本页。',
        'AI 永远没有直接写入业务数据的权限：所有动作都经过这道人工关卡，且全程记录审计。'
      ],
      en: [
        'Only admin and maintainer can open this page.',
        'AI can never write business data directly: every action passes this human gate and is fully audited.'
      ]
    }
  },
  {
    id: 'audit',
    title: { zh: '审计', en: 'Audit' },
    purpose: {
      zh: '按 request_id 精确追溯一次请求留下的全部审计记录。',
      en: 'Trace every audit record left by a single request via its request_id.'
    },
    usage: {
      zh: [
        '每个写操作的响应都带 request_id（提交结果和错误提示里都能看到）。',
        '在审计页输入 request_id，概要区显示记录条数、操作用户、客户端 IP；明细表列出每条记录的时间、HTTP 方法、路径、状态码和 action。'
      ],
      en: [
        'Every write response carries a request_id (shown in submission results and error messages).',
        'Enter it on the Audit page: the summary shows record count, operating user and client IP; the detail table lists each record\'s time, HTTP method, path, status code and action.'
      ]
    },
    tips: {
      zh: [
        '只支持按 request_id 精确查询，没有全量浏览。',
        '审计表为只追加（append-only），任何人都不能修改或删除记录。'
      ],
      en: [
        'Lookup is by exact request_id only — there is no full browsing.',
        'The audit table is append-only: records can never be modified or deleted.'
      ]
    }
  },
  {
    id: 'admin-users',
    title: { zh: '用户管理', en: 'User Management' },
    purpose: {
      zh: 'admin 管理用户账号：创建、角色、密码、启用禁用。',
      en: 'Admins manage user accounts: creation, roles, passwords, enable/disable.'
    },
    usage: {
      zh: [
        '创建用户：用户名、显示名、角色、初始密码（可留空由系统生成）；成功后弹出临时密码，复制给新同事。',
        '修改角色：admin / maintainer / member / viewer（agent 为系统内部角色，不可分配）。',
        '重置密码：生成新的临时密码，该用户下次登录会被强制改密。',
        '禁用 / 启用：禁用后无法登录，账号数据保留（系统不提供删除用户）。',
        '支持按用户名 / 显示名搜索。'
      ],
      en: [
        'Create a user with username, display name, role and initial password (leave blank to auto-generate); the temporary password pops up for you to copy and hand over.',
        'Change roles among admin / maintainer / member / viewer (agent is an internal role and cannot be assigned).',
        'Reset password: generates a new temporary password; the user is forced to change it at next login.',
        'Disable / enable: a disabled user cannot log in, but the account is kept (there is no user deletion).',
        'Search by username or display name.'
      ]
    },
    tips: {
      zh: ['不能对自己的账号执行管理操作。', '本页仅 admin 可见。'],
      en: ['You cannot manage your own account.', 'This page is visible to admin only.']
    }
  },
  {
    id: 'settings',
    title: { zh: '设置', en: 'Settings' },
    purpose: {
      zh: '个人账号设置与快捷入口。',
      en: 'Personal account settings and shortcuts.'
    },
    usage: {
      zh: [
        '修改密码：输入旧密码和新密码（两次一致）。',
        '语言切换：中文 / English，即时生效并保存到账号，换设备也跟随。',
        '快捷入口：AI 审核（admin / maintainer）、用户管理（admin）、审计日志（所有人）。',
        '退出登录。'
      ],
      en: [
        'Change password: enter your old password and the new one twice.',
        'Language: 中文 / English, applied instantly and saved to your account across devices.',
        'Shortcuts: AI review (admin / maintainer), user management (admin), audit log (everyone).',
        'Log out.'
      ]
    },
    tips: {
      zh: ['被要求强制改密时只能访问本页，改完才能进入其他页面。'],
      en: ['While a forced password change is pending, this is the only page you can reach.']
    }
  },
  {
    id: 'system-update',
    title: { zh: '系统更新', en: 'System Update' },
    purpose: {
      zh: 'admin 在设置页直接完成版本检查与在线升级，无需 SSH 登录服务器。',
      en: 'Admins can check versions and upgrade the system online from the Settings page — no SSH needed.'
    },
    usage: {
      zh: [
        '「检查更新」：显示当前版本、远程最新版本（短 hash）和落后 commit 数。',
        '「开始更新」：触发更新流水线，下方终端实时滚动更新日志（步骤 / 输出 / 错误）；刷新页面后日志流自动恢复。',
        '更新由独立 runner 容器执行 7 步流水线：预检 → 记录当前状态 → git pull → 变更检测 → 构建镜像 → 滚动更新 → 全栈健康检查；滚动更新或健康检查失败会自动回滚。'
      ],
      en: [
        '"Check for updates": shows the current version, the latest remote version (short hash) and how many commits behind you are.',
        '"Start update": triggers the update pipeline; the terminal below streams live logs (steps / output / errors) and restores automatically after a page refresh.',
        'The update runs in a dedicated runner container through a 7-step pipeline: preflight → record current state → git pull → change detection → build images → rolling update → full-stack health check. Failures in the rolling update or health check trigger an automatic rollback.'
      ]
    },
    tips: {
      zh: [
        '仅 admin 可见；同一时间只允许一个更新任务，重复触发会返回冲突提示。',
        '更新期间服务会短暂重启，建议提前通知团队。'
      ],
      en: [
        'Visible to admin only; only one update can run at a time — concurrent triggers get a conflict response.',
        'Services restart briefly during the update, so notify the team beforehand.'
      ]
    }
  }
]
</script>

<style scoped>
.title-block {
  display: grid;
  gap: 4px;
}

.title-block .muted {
  font-size: 13px;
}

.manual-layout {
  align-items: start;
  display: grid;
  gap: var(--space-5);
  grid-template-columns: 220px minmax(0, 1fr);
}

.toc {
  display: grid;
  gap: 8px;
  padding: 14px 16px;
  position: sticky;
  /* R7 审查闭环：长目录（22 项）在 768px 视口高度内可滚动达末项 */
  max-height: calc(100vh - 2 * var(--space-6));
  overflow-y: auto;
  top: calc(var(--topbar-height) + var(--space-6));
}

.toc-chip {
  align-items: center;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  color: var(--text-2);
  display: inline-flex;
  font-size: 13px;
  gap: 6px;
  padding: 5px 12px 5px 6px;
  transition:
    border-color 0.15s ease,
    color 0.15s ease;
}

.toc-chip:hover {
  border-color: var(--brand-500);
  color: var(--brand-600);
}

.toc-num {
  align-items: center;
  background: var(--brand-050);
  border-radius: var(--radius-full);
  color: var(--brand-600);
  display: inline-flex;
  font-size: 11px;
  font-weight: 600;
  height: 20px;
  justify-content: center;
  min-width: 20px;
  padding: 0 5px;
}

.manual-section {
  scroll-margin-top: calc(var(--topbar-height) + var(--space-6));
}

.manual-content {
  min-width: 0;
}

.section-head {
  align-items: center;
  border-bottom: 1px solid var(--border);
  display: flex;
  gap: 10px;
  margin-bottom: 14px;
  padding-bottom: 12px;
}

.section-num {
  align-items: center;
  background: linear-gradient(135deg, var(--brand-500), var(--brand-700));
  border-radius: 8px;
  color: var(--text-inverse);
  display: inline-flex;
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 700;
  height: 28px;
  justify-content: center;
  min-width: 28px;
  padding: 0 6px;
}

.section-head h3 {
  font-size: 16px;
}

.purpose {
  color: var(--text-2);
  margin-bottom: 14px;
}

.purpose-label {
  background: var(--brand-050);
  border-radius: 4px;
  color: var(--brand-600);
  display: inline-block;
  font-size: 12px;
  font-weight: 600;
  margin-right: 8px;
  padding: 1px 8px;
}

.section-cols {
  display: grid;
  gap: 18px;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
}

.col h4 {
  color: var(--text-3);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  margin-bottom: 8px;
  text-transform: uppercase;
}

.line-list {
  display: grid;
  gap: 6px;
  list-style: none;
  margin: 0;
  padding: 0;
}

.line-list li {
  color: var(--text-2);
  line-height: 1.65;
  padding-left: 18px;
  position: relative;
}

.line-list li::before {
  background: var(--brand-500);
  border-radius: var(--radius-full);
  content: '';
  height: 6px;
  left: 2px;
  position: absolute;
  top: 9px;
  width: 6px;
}

.line-list.tips li::before {
  background: var(--warn);
}

@media (max-width: 768px) {
  .manual-layout {
    display: block;
  }

  .toc {
    display: flex;
    flex-wrap: wrap;
    position: static;
  }

  .section-cols {
    grid-template-columns: 1fr;
  }
}
</style>
