# 智汇人事 · 智能员工管理系统

**Zhihui HRMS — an end-to-end HR management system built with Node.js, SQLite and vanilla web tech.**

一个可直接运行的全栈人事管理系统：从登录、组织架构、员工档案，到考勤、请假、薪资、招聘、试用期、合同、培训、绩效、公告与经营报表，覆盖六类角色的完整工作流。后端只使用 Node.js 内置模块（`node:http` + `node:sqlite`），前端零构建、零框架。

An end-to-end HRMS demo covering the full employee lifecycle. The backend uses only Node.js built-ins (`node:http` + `node:sqlite`); the frontend is plain HTML/CSS/JS with no build step.

![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.5-339933?logo=nodejs&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white)
![No framework](https://img.shields.io/badge/backend-no%20framework-2F7D5F)
![License](https://img.shields.io/badge/license-MIT-B07A2A)

> 界面语言为中文，代码、接口与文档中的命名保持英文。  
> The UI is in Chinese; code, APIs and identifiers are in English.

---

## 界面预览 / Screenshots

<table>
  <tr>
    <td align="center" width="50%"><img src="report/shots/app/01-login.png" width="440" alt="登录页"><br><sub>登录 / Sign in</sub></td>
    <td align="center" width="50%"><img src="report/shots/app/02-employee-dashboard.png" width="440" alt="员工工作台"><br><sub>员工工作台 / Employee dashboard</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="report/shots/app/08-gm-dashboard.png" width="440" alt="总经理驾驶舱"><br><sub>总经理驾驶舱 / GM cockpit</sub></td>
    <td align="center"><img src="report/shots/app/09-ops.png" width="440" alt="运维控制台"><br><sub>运维控制台 / Ops console</sub></td>
  </tr>
</table>

<details>
<summary>展开更多界面（5 张）/ More screenshots</summary>

<br>

<table>
  <tr>
    <td align="center" width="50%"><img src="report/shots/app/03-my-attendance.png" width="440" alt="我的考勤"><br><sub>我的考勤 / My attendance</sub></td>
    <td align="center" width="50%"><img src="report/shots/app/04-manager-dashboard.png" width="440" alt="经理工作台"><br><sub>经理工作台 / Manager dashboard</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="report/shots/app/05-manager-leave.png" width="440" alt="经理审批"><br><sub>请假审批 / Leave approval</sub></td>
    <td align="center"><img src="report/shots/app/06-hr-employees.png" width="440" alt="员工档案"><br><sub>员工档案 / Employee records</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="report/shots/app/07-finance-salary.png" width="440" alt="薪资核算"><br><sub>薪资核算 / Payroll</sub></td>
    <td align="center"><sub>全部 10 张原图见 <a href="report/shots/app/">report/shots/app/</a></sub></td>
  </tr>
</table>

</details>

> 截图均为本地运行后的真实界面（演示数据）。  
> All screenshots are captured from the running app with demo data.

---

# 中文文档

## 1. 项目简介

「智汇人事」是一个面向中小企业的智能员工管理系统。项目最初是课程设计，现已迭代为一个功能完整、可本地运行的全栈应用：

- **无需数据库服务**：数据存放在单个 SQLite 文件中，克隆后 `npm install && npm start` 即可使用。
- **无需前端构建**：所有页面是原生 HTML/CSS/JS，改完刷新即可，适合教学、答辩演示和二次开发。
- **完整的业务闭环**：招聘 → 入职 → 试用期 → 转正 → 调岗/调薪 → 合同续签 → 离职，以及考勤、请假、薪资、报表、公告、培训、绩效。
- **六类角色、严格的数据范围**：员工只能看自己，经理看本部门树，财务看全公司考勤薪资，人事管档案与招聘，总经理只读经营数据，运维管账号与审计。

## 2. 功能特性

| 角色 | 工作台能力 |
| --- | --- |
| 员工 `EMPLOYEE` | 我的工作台、打卡与月历、请假申请/撤回、工资条、培训课程与播放、季度目标、我的合同、公告、通知 |
| 部门经理 `MANAGER` | 本部门及下级组：团队概览、排班、目标绩效、培训名单、招聘进展、试用期评估、请假一审、团队报表 |
| 财务经理 `FINANCE` | 全公司考勤与薪资核算/发放、统计报表；同时管理财务部排班、绩效与培训 |
| 人事 `HR` | 招聘 ATS、入职与试用、员工档案、组织架构、合同、假期配置、账号与身份、培训、公告 |
| 总经理 `GM` | 经营驾驶舱、风险预警、规则外审批、经济报告、组织与人才、招聘/试用期概览、公告管理（全部只读） |
| 运维 `ADMIN` | 全部模块 + 运维控制台：账号启停、角色/菜单权限、数据字典、登录与操作日志、薪资查看审计 |

**核心模块**

- **认证与账号**：统一建号、账号密码登录、忘记密码（工号 + 身份证）、运维/总经理二级密码、scrypt 存储、验证码限流、登录锁定、HttpOnly 会话。
- **组织架构**：多级部门树（含小组）、岗位、负责人、编制与在岗人数、组织图。
- **员工档案**：全字段档案、CSV 批量导入/导出（行级错误提示）、合同、异动时间线、电子档案完整度。
- **考勤**：上/下班打卡（可带定位）、月历与月汇总、补录、异常提醒、员工申诉与 HR 处理、考勤规则配置。
- **请假**：部门经理一审 → 人事终审的两级审批、余额扣减、撤回、假期类型与年度额度调整。
- **薪资**：月度核算、逐条/批量发放、工资条、薪资标准与调薪历史、社保/公积金/个税计算。
- **招聘 ATS**：招聘需求、五阶段候选人看板、面试安排与结果、Offer 审批/发送/接受、待入职与一键入职。
- **试用期与合同**：30/60/90 天评估、转正决策、合同模板与占位符渲染、批量签署、30/15/7 天到期任务。
- **人才库 / 福利 / 培训 / 绩效 / 排班**：候选人沉淀与推荐、福利计划与参保、课程与场次/报名/本地视频、季度目标与评价、30 天排班表。
- **报表**：人员结构、考勤分析、薪资成本、招聘转化、自定义报表（字段白名单 + CSV 导出）。
- **公告与通知**：发布/编辑/置顶/撤回、已读回执与阅读率、站内通知与统一待办。
- **AI 助手**：基于 SQLite 实时数据的规则式问答（假期余额、考勤统计、待办、部门人数、薪资概览），不调用外部大模型。
- **运维与审计**：账号、角色菜单矩阵、字典、日志、薪资查看原因校验与审计留痕。

> 详细的接口清单（100+ 路由）与测试说明见 [`app/README.md`](app/README.md)。  
> 尚未实现/仍为演示位的功能见 [`docs/未完成功能清单.md`](docs/未完成功能清单.md)。

## 3. 技术栈

| 层次 | 选型 | 说明 |
| --- | --- | --- |
| 运行时 | Node.js ≥ 22.5 | 使用内置 `node:sqlite`，无需编译原生依赖 |
| HTTP | `node:http` | 自建路由、静态资源、CSP、安全响应头 |
| 数据库 | SQLite（WAL） | 单文件 `app/data/auth.db`，启动自动建表/迁移/种子数据 |
| 前端 | 原生 HTML / CSS / JS | 无框架、无打包、无 CDN 依赖，可离线运行 |
| 邮件 | `nodemailer` | 可选，用于验证码与通知；演示模式不依赖邮件 |
| 表格 | `xlsx` | 服务端导入/导出 Excel/CSV |
| 测试 | Node 脚本 | 24 个接口级测试文件、134 项断言，覆盖六类角色与主要业务闭环 |

安全要点：scrypt 密码哈希、验证码 HMAC 摘要、会话 token 只存 SHA-256、`HttpOnly` + `SameSite=Lax` Cookie、CSP、Origin 校验、请求体大小限制、登录失败锁定。

### 分层架构 / Layered architecture

![系统分层架构](report/shots/app/00-structure.png)

六类用户 → 四类表现层入口 → 统一 HTTP 路由与鉴权中间件（会话、角色、数据范围、二级密码、限流与锁定）→ 业务模块 → SQLite 业务库 / 文件导入导出 / 审计日志。

## 4. 目录结构

```text
web_program/
├── app/                    # 可运行的系统
│   ├── server/             # 后端：路由、认证、员工/经理/人事/人才/总经理/运维域
│   ├── public/             # 前端：登录、账号、运维控制台、HRMS 工作台、播放页
│   ├── test/               # 接口测试（24 个 *.test.js）
│   ├── scripts/            # 邮件自检、上线切换脚本
│   ├── data/               # 运行时生成：SQLite 与密钥（已忽略）
│   ├── start.ps1 / stop.ps1
│   ├── .env.example        # 配置样例
│   └── README.md           # 详细接口与模块说明
├── design/                 # 高保真静态原型（双击 HTML 即可打开）
├── docs/                   # 系统设计文档、角色清单、运维设计、未完成清单
├── report/                 # 课程设计报告、模板与界面截图
├── uploads/                # 运行时上传目录（已忽略）
├── README.md
├── LICENSE
└── .gitignore
```

## 5. 快速开始

### 环境要求

- Node.js **22.5+**（推荐 22 LTS 或 24）
- Windows / macOS / Linux 均可；Windows 可直接用附带脚本

### 安装与启动

```bash
cd app
npm install
npm start
```

或使用 PowerShell 脚本（后台启动并自检，关闭终端不退出）：

```powershell
cd app
powershell -ExecutionPolicy Bypass -File .\start.ps1
# 停止： .\stop.ps1
```

启动后访问：

- 登录：<http://127.0.0.1:5180/login>
- 员工/管理工作台：<http://127.0.0.1:5180/app>
- 运维控制台：<http://127.0.0.1:5180/ops>
- 忘记密码：<http://127.0.0.1:5180/forgot>

首次启动会创建 `app/data/auth.db`、会话密钥并写入演示数据。删除 `app/data/auth.db*` 后重启即可重置。

### 演示账号

| 登录名 | 姓名 | 角色 | 密码 | 说明 |
| --- | --- | --- | --- | --- |
| `admin` | 顾承宇 | 运维 ADMIN | `Admin@123` | 另需二级密码 `Ops@2026` |
| `gm` | 顾承宇 | 总经理 GM | `Admin@123` | 另需二级密码 `Ops@2026`，只读 |
| `hr` | 林澈 | 人事 HR | `Admin@123` | 招聘、档案、组织、账号、培训 |
| `manager` | 沈知远 | 部门经理 | `Admin@123` | 研发部 |
| `finance` | 苏晚晴 | 财务经理 | `Admin@123` | 全公司考勤与薪资 |
| `market` | 郑望 | 部门经理 | `Admin@123` | 市场部 |
| `chen` | 陈屿 | 员工 | `Admin@123` | 仅本人数据 |

> 演示账号仅在 `AUTH_DEV_MODE=1` 时自动创建。上线前请修改密码与 `OPERATOR_PASS`。

## 6. 配置说明

复制 `app/.env.example` 为 `app/.env`，按需修改：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` / `HOST` | `5180` / `127.0.0.1` | 监听地址；对外部署可改 `0.0.0.0` 并置于反向代理后 |
| `AUTH_DEV_MODE` | `1` | `1` 演示模式（验证码回显、自动建演示账号）；生产设为 `0` |
| `OPERATOR_PASS` | `Ops@2026` | 运维/总经理登录的二级密码，**上线前务必修改** |
| `AUTH_SECRET` | 自动生成 | 会话签名密钥；生产建议显式设置为 ≥32 字符 |
| `DB_FILE` | `data/auth.db` | SQLite 文件路径 |
| `COOKIE_SECURE` | `0` | HTTPS 下设为 `1` |
| `COMPANY_MAILBOX` | 空 | 公司总邮箱；留空时使用 `SMTP_USER` |
| `SMTP_HOST/PORT/USER/PASS` | 空 | SMTP 通道；`SMTP_PASS` 填授权码而非登录密码 |
| `MAIL_FROM` | 示例地址 | 发件人；QQ 邮箱要求与 `SMTP_USER` 一致 |

邮件自检：

```bash
cd app
npm run check-mail -- you@example.com
```

`.env`、`data/`、`uploads/`、`node_modules/` 均已加入 `.gitignore`，不会提交到 Git。

## 7. 测试

```bash
cd app
npm test
```

覆盖认证、通道、员工、经理、人事、生命周期、组织、假期配置、运维、权限、AI、总经理、公告、招聘、试用期、合同、编制、人才库、福利、报表、任务等 24 个测试文件，共 134 项断言，当前全部通过。

## 8. 文档索引

| 文档 | 内容 |
| --- | --- |
| [`app/README.md`](app/README.md) | 接口清单、账号模型、安全设计、各角色工作台说明 |
| [`docs/智能员工管理系统-系统设计文档.md`](docs/智能员工管理系统-系统设计文档.md) | 完整系统设计：架构、模块、数据库、接口、AI、测试与验收（原定 Spring Boot + Vue3 方案，本仓库为其 Node.js 可运行实现） |
| [`docs/角色功能清单.md`](docs/角色功能清单.md) | 六类角色的菜单与操作权限 |
| [`docs/运维端角色菜单设计.md`](docs/运维端角色菜单设计.md) | 运维控制台的角色/菜单模型 |
| [`docs/总经理界面设计.md`](docs/总经理界面设计.md) | 总经理驾驶舱与经营报表设计 |
| [`docs/聚才林架构解读与功能增强分析.md`](docs/聚才林架构解读与功能增强分析.md) | 竞品分析与 P0 增强建议 |
| [`docs/未完成功能清单.md`](docs/未完成功能清单.md) | 当前完成度、演示位与后续计划 |
| [`design/README.md`](design/README.md) | 静态原型的页面、交互与设计系统 |

## 9. 上传到 GitHub

仓库已初始化并准备好 `.gitignore`。首次推送：

```bash
# 1. 在 GitHub 新建空仓库（不要勾选 README / .gitignore / License）
#    https://github.com/new

# 2. 在项目根目录执行
git add .
git commit -m "chore: initial commit"
git branch -M main
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
```

**认证方式（二选一）**

- **HTTPS + PAT**：GitHub → Settings → Developer settings → Personal access tokens，生成带 `repo` 权限的 token，推送时用户名填 GitHub 用户名、密码填 token。
- **SSH**：`ssh-keygen -t ed25519 -C "you@example.com"`，把 `~/.ssh/id_ed25519.pub` 添加到 GitHub → SSH keys，然后把远程地址换成 `git@github.com:<用户名>/<仓库名>.git`。

**推送前自检**

```bash
git status                 # 确认没有 .env / data/ / node_modules / uploads
git ls-files | wc -l       # 当前约 160 个文件
git count-objects -vH      # 仓库体积应小于 20 MB
```

如果误提交了密钥或数据库，使用 `git rm --cached <file>` 移除并重新提交；若已推送，请立即更换密钥。大于 100 MB 的文件会被 GitHub 拒绝，需要 Git LFS 或移出仓库。

---

# English

## 1. Overview

**Zhihui HRMS** is a runnable, full-stack HR management system for small and medium businesses. It started as a course project and has grown into a complete local-first application:

- **No database server** — data lives in a single SQLite file. Clone, `npm install`, `npm start`.
- **No frontend build** — plain HTML/CSS/JS, no bundler, no CDN, works offline.
- **Full employee lifecycle** — recruitment → onboarding → probation → regularization → transfer/salary change → contract renewal → offboarding, plus attendance, leave, payroll, reporting, notices, training and performance.
- **Six roles with strict data scopes** — employees see only themselves, managers see their department tree, finance sees company-wide attendance/payroll, HR owns records and recruiting, the GM gets read-only business analytics, and ops administers accounts and audits.

## 2. Features

| Role | Workspace capabilities |
| --- | --- |
| `EMPLOYEE` | Personal dashboard, punch clock and monthly calendar, leave requests/withdrawal, payslips, training courses and player, quarterly goals, own contracts, notices |
| `MANAGER` | Department tree: team overview, 30-day shifts, OKRs and reviews, training rosters, recruiting progress, probation reviews, first-level leave approval, team reports |
| `FINANCE` | Company-wide attendance and payroll run/payment, analytics; also manages finance department shifts, performance and training |
| `HR` | Recruitment ATS, onboarding and probation, employee records, org structure, contracts, leave configuration, accounts and identities, training, notices |
| `GM` | Executive cockpit, risk alerts, out-of-policy approvals, financial report, org and talent, recruiting/probation overview, notice management (read-only) |
| `ADMIN` | Everything, plus the ops console: account enable/disable, roles/menus, dictionaries, login and operation logs, salary-view audit |

**Modules**

- **Auth & accounts** — centralized account creation, password login, forgot-password (employee ID + national ID), second password for ops/GM, scrypt hashing, code rate limiting, lockout, HttpOnly sessions.
- **Organization** — multi-level department tree, positions, managers, headcount/establishment, org chart.
- **Employee records** — full profiles, CSV import/export with row-level errors, contracts, change timeline, e-file completeness.
- **Attendance** — punch in/out (optional geolocation), calendar and monthly summary, manual fixes, anomaly reminders, appeals, configurable rules.
- **Leave** — two-stage approval (manager → HR), balance deduction, withdrawal, leave types and yearly quota adjustments.
- **Payroll** — monthly calculation, single/batch payment, payslips, salary standards and adjustment history, social insurance/housing fund/tax.
- **Recruitment ATS** — requisitions, five-stage candidate board, interviews and feedback, offer approval/send/accept, onboarding.
- **Probation & contracts** — 30/60/90-day reviews, regularization, contract templates with placeholders, batch signing, 30/15/7-day expiry tasks.
- **Talent pool / benefits / training / performance / shifts** — candidate pool and referrals, benefit plans and enrollment, courses with sessions/enrollment/local video, quarterly goals, 30-day shift board.
- **Reporting** — headcount structure, attendance, payroll cost, recruiting funnel, custom reports (field allow-list + CSV export).
- **Notices & notifications** — publish/edit/pin/withdraw, read receipts and read rate, in-app notifications, unified todo list.
- **AI assistant** — rule-based Q&A over live SQLite data (leave balances, attendance stats, approvals, headcount, payroll overview); no external LLM.
- **Ops & audit** — accounts, role-menu matrix, dictionaries, logs, salary-view reason and audit trail.

## 3. Tech Stack

| Layer | Choice | Notes |
| --- | --- | --- |
| Runtime | Node.js ≥ 22.5 | Built-in `node:sqlite`; no native addons |
| HTTP | `node:http` | Hand-rolled routing, static files, CSP, security headers |
| Database | SQLite (WAL) | Single file `app/data/auth.db`; auto-migrate and seed on boot |
| Frontend | Vanilla HTML/CSS/JS | No framework, no bundler, no CDN |
| Mail | `nodemailer` | Optional SMTP for codes/notifications |
| Spreadsheets | `xlsx` | Server-side Excel/CSV import and export |
| Tests | Node scripts | 24 API-level test files (134 assertions) across all roles |

Security: scrypt password hashing, HMAC-digested verification codes, SHA-256 session tokens, `HttpOnly` + `SameSite=Lax` cookies, CSP, Origin checks, body-size limits and login lockout.

### Architecture diagram

![Layered architecture](report/shots/app/00-structure.png)

Six user roles → four presentation entry points → a single HTTP routing and auth middleware (session, role, data scope, second password, rate limiting and lockout) → business modules → SQLite, import/export and audit logs.

## 4. Repository Layout

```text
web_program/
├── app/                    # The runnable system
│   ├── server/             # Backend: routing, auth, employee/manager/HR/talent/GM/ops domains
│   ├── public/             # Frontend: login, accounts, ops console, HRMS workspace, player
│   ├── test/               # 24 API test files
│   ├── scripts/            # Mail self-check and go-live helpers
│   ├── data/               # Runtime SQLite + secret (git-ignored)
│   ├── start.ps1 / stop.ps1
│   └── README.md           # Detailed API and module reference
├── design/                 # High-fidelity static prototype (open the HTML directly)
├── docs/                   # System design, role matrix, ops/GM design, roadmap
├── report/                 # Course report, template and UI screenshots
├── uploads/                # Runtime uploads (git-ignored)
├── README.md
├── LICENSE
└── .gitignore
```

## 5. Quick Start

Requirements: **Node.js 22.5+** (22 LTS or 24 recommended).

```bash
cd app
npm install
npm start
```

On Windows you can also use the bundled scripts (starts in the background and runs a health check):

```powershell
cd app
powershell -ExecutionPolicy Bypass -File .\start.ps1
# stop: .\stop.ps1
```

Open:

- Login: <http://127.0.0.1:5180/login>
- Workspace: <http://127.0.0.1:5180/app>
- Ops console: <http://127.0.0.1:5180/ops>
- Forgot password: <http://127.0.0.1:5180/forgot>

The first run creates `app/data/auth.db` and seeds demo data. Delete `app/data/auth.db*` and restart to reset.

### Demo Accounts

| Username | Name | Role | Password | Notes |
| --- | --- | --- | --- | --- |
| `admin` | 顾承宇 | Ops admin | `Admin@123` | Second password `Ops@2026` |
| `gm` | 顾承宇 | General manager | `Admin@123` | Second password `Ops@2026`; read-only |
| `hr` | 林澈 | HR | `Admin@123` | Recruiting, records, org, accounts |
| `manager` | 沈知远 | Manager | `Admin@123` | R&D department |
| `finance` | 苏晚晴 | Finance manager | `Admin@123` | Company-wide attendance/payroll |
| `market` | 郑望 | Manager | `Admin@123` | Marketing department |
| `chen` | 陈屿 | Employee | `Admin@123` | Own data only |

Demo accounts are seeded only when `AUTH_DEV_MODE=1`. Change passwords and `OPERATOR_PASS` before any real deployment.

## 6. Configuration

Copy `app/.env.example` to `app/.env` and adjust:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` / `HOST` | `5180` / `127.0.0.1` | Listen address; bind `0.0.0.0` behind a reverse proxy if needed |
| `AUTH_DEV_MODE` | `1` | Demo mode (codes echoed, demo accounts seeded); set `0` in production |
| `OPERATOR_PASS` | `Ops@2026` | Second password for ops/GM — **change it** |
| `AUTH_SECRET` | auto | Session signing secret; set an explicit ≥32-char value in production |
| `DB_FILE` | `data/auth.db` | SQLite path |
| `COOKIE_SECURE` | `0` | Set `1` under HTTPS |
| `COMPANY_MAILBOX` | empty | Company mailbox; falls back to `SMTP_USER` |
| `SMTP_*` / `MAIL_FROM` | empty | Optional SMTP channel; `SMTP_PASS` is an app password |

Mail self-check: `cd app && npm run check-mail -- you@example.com`.

`.env`, `data/`, `uploads/` and `node_modules/` are git-ignored.

## 7. Tests

```bash
cd app
npm test
```

24 API-level test files (134 assertions) cover auth, mail channels, employee/manager/HR domains, lifecycle, org, leave config, ops, access control, AI, GM, notices, recruiting, probation, contracts, establishment, talent pool, benefits, reporting and tasks.

## 8. Documentation

| Document | Contents |
| --- | --- |
| [`app/README.md`](app/README.md) | API reference, account model, security design, role workspaces |
| [`docs/智能员工管理系统-系统设计文档.md`](docs/智能员工管理系统-系统设计文档.md) | Full system design: architecture, modules, schema, APIs, AI, testing (originally specified as Spring Boot + Vue3; this repo is the Node.js implementation) |
| [`docs/角色功能清单.md`](docs/角色功能清单.md) | Menu and action permissions for all six roles |
| [`docs/运维端角色菜单设计.md`](docs/运维端角色菜单设计.md) | Ops console role/menu model |
| [`docs/总经理界面设计.md`](docs/总经理界面设计.md) | GM cockpit and financial report design |
| [`docs/未完成功能清单.md`](docs/未完成功能清单.md) | Current completeness, demo placeholders and roadmap |
| [`design/README.md`](design/README.md) | Static prototype pages, flows and design system |

## 9. Publishing to GitHub

```bash
# 1. Create an empty repository on GitHub (no README/.gitignore/License)
#    https://github.com/new

# 2. From the project root
git add .
git commit -m "chore: initial commit"
git branch -M main
git remote add origin https://github.com/<your-user>/<repo>.git
git push -u origin main
```

Authenticate with a **personal access token** (`repo` scope) over HTTPS, or add an SSH key and use `git@github.com:<user>/<repo>.git`. Before pushing, run `git status` and confirm that `.env`, `data/`, `node_modules/` and `uploads/` are not staged. Files over 100 MB are rejected by GitHub; use Git LFS or keep them out of the repository.

---

## License

MIT — see [LICENSE](LICENSE).

## Acknowledgements

Designed and built as a course project of the 2024 Data Science program; UI inspired by editorial-style enterprise dashboards rather than generic admin templates.