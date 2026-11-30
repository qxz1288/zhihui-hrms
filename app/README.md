# 智汇人事 · 认证与账号管理

员工管理系统的第一个功能模块：**账号统一创建 + 邮箱/账号双入口登录 + 运维二级密码**。
对应设计文档《智能员工管理系统-系统设计文档》M1「认证与系统管理」，后续可平移到 Spring Boot 实现。

- 不再开放自助注册。新账号由**人事专员 / 运维人员**在 `/accounts` 创建
- 所有验证码只发送到**公司总邮箱**（`COMPANY_MAILBOX`），由人事保管
- 登录页先选**登录身份**，再选入口：
  - **普通员工**（含部门经理）：只有账号入口，登录名 + 密码
  - **人事专员**：邮箱入口（公司总邮箱 + 登录名 + 密码/验证码）与账号入口都可用
  - **运维人员**：与人事相同，另加**二级密码**，无论哪个入口都要校验
- 身份与账号角色必须匹配：员工身份不能登录人事/运维账号，反之亦然
- 验证码通过 SMTP **真实发送**（配置凭据后）；演示模式下显示在页面与服务端日志

## 界面预览

| 登录 | 员工工作台 |
| --- | --- |
| ![登录](../report/shots/app/01-login.png) | ![员工工作台](../report/shots/app/02-employee-dashboard.png) |
| **总经理驾驶舱** | **运维控制台** |
| ![总经理驾驶舱](../report/shots/app/08-gm-dashboard.png) | ![运维控制台](../report/shots/app/09-ops.png) |

更多截图见 [`report/shots/app/`](../report/shots/app/)。

```
app/
├── server/            认证服务（Node 内置 http + node:sqlite，无 Web 框架）
│   ├── index.js       HTTP 入口、路由、静态资源、安全头
│   ├── auth.js        账号创建 / 双入口登录 / 身份与角色 / 二级密码 / 会话 / 锁定
│   ├── employee.js    员工域：档案、考勤、请假、工资条、通知、申诉、改密
│   ├── manager.js     经理域：团队概览、请假一审、团队考勤、部门报表
│   ├── hr.js          人事域：名录/档案、终审、考勤补录、薪资核算与发放、报表、合同与离职
│   ├── talent.js      P0 人才域：招聘 ATS、Offer 审批、入职办理、试用期评估、合同模板与到期任务
│   ├── gm.js          总经理端：经营驾驶舱、风险、规则外审批、经营报表
│   ├── ops.js         运维域：账号、角色菜单、字典、日志、薪资查看审计
│   ├── ai.js          助手：规则式问答，查询 SQLite 实时数据
│   ├── codes.js       验证码签发、校验、限流（统一发往公司总邮箱）
│   ├── security.js    scrypt、HMAC、用户名与密码校验
│   ├── mailer.js      SMTP 邮件通道
│   ├── db.js          SQLite 表结构、迁移与用户名回填
│   ├── config.js      环境变量与默认值
│   └── errors.js      统一错误模型
├── public/            登录、账号管理、账户页、运维控制台（原生 HTML/CSS/JS，无构建）
│   └── hrms/          员工工作台（员工 / 经理 / 人事 / 总经理 / 公告页面已接真实接口）
├── test/              接口测试（auth / channels / employee / manager / hr / hr-lifecycle / org-admin / leave-config / ops / ops-access / org / ai / gm / notice / talent-recruitment / talent-probation / talent-contract）
├── scripts/           send-test-mail.js 邮件自检、setup-mail.ps1、go-live.ps1
├── .env.example       配置样例
└── data/              SQLite 数据库与会话密钥（运行时生成）
```

## 快速开始

```powershell
cd E:\web_program\app
npm install --cache .npm-cache     # 若尚未安装依赖
npm start
```

打开 <http://127.0.0.1:5180/login>。

也可以双击或在终端运行脚本：`.\start.ps1` 会在后台启动服务并自检（关闭终端不影响服务），`.\stop.ps1` 按端口 5180 停止服务。日志写入 `data/server.out.log`、`data/server.err.log`。

演示账号（开发模式首次启动自动写入）：

| 登录名 | 姓名 | 账号类型 | 密码 | 说明 |
| --- | --- | --- | --- | --- |
| `admin` | 顾承宇 | 运维 ADMIN | `Admin@123` | 另需二级密码 `Ops@2026` |
| `gm` | 顾承宇 | 总经理 GM | `Admin@123` | 另需二级密码 `Ops@2026`；只读经营数据 |
| `hr` | 林澈 | 人事 HR | `Admin@123` | 招聘、入职、账号创建与培训 |
| `manager` | 沈知远 | 部门经理 MANAGER | `Admin@123` | 研发部：排班、目标绩效、培训与审批 |
| `finance` | 苏晚晴 | 财务经理 FINANCE | `Admin@123` | 全公司考勤与薪资，兼财务部团队管理 |
| `market` | 郑望 | 部门经理 MANAGER | `Admin@123` | 市场部：排班、目标绩效、培训与审批 |
| `chen` | 陈屿 | 员工 EMPLOYEE | `Admin@123` | 只能账号登录 |

首次启动会在 `data/` 下生成 `auth.db` 与会话密钥 `.secret`。删除 `data/auth.db` 可重置演示数据。
运维二级密码由 `OPERATOR_PASS` 控制，上线前务必修改。

> 旧版按邮箱注册的账号会自动迁移：登录名取邮箱前缀，例如 `3696957322@qq.com` → `3696957322`。
> 密码不变，首次用新登录名登录后可在账号页确认。

## 账号模型

登录页不再选择身份：填写账号与密码后，系统按账号自身角色进入对应工作台。运维（ADMIN）与总经理（GM）额外需要二级密码；忘记密码可用「工号 + 身份证号」验证后直接重设。

| 创建时选择 | 系统角色 | 进入工作台后的范围 |
| --- | --- | --- |
| 员工 | EMPLOYEE | 我的工作台、我的考勤、我的请假、我的薪资、我的培训、我的目标、组织架构 |
| 部门经理 | MANAGER | 本部门及下属组：团队员工、排班、目标绩效、培训、招聘进展、试用期评估、待我审批、团队报表 |
| 财务经理 | FINANCE | 全公司考勤与薪资、统计报表，兼本部门团队管理（排班/绩效/培训） |
| 人事经理 | HR | 招聘、入职与试用、员工档案、组织、账号与身份、培训、公告 |
| 运维 | ADMIN | 全部模块，含系统设置、账号与审计；需二级密码 |
| 总经理 | GM | 经营驾驶舱、组织与人才、招聘进展、试用期概览、审批决策（规则外）、经济报告、公告；全部只读；需二级密码 |

> 总经理账号只能由运维创建；人事可创建员工、部门经理、财务经理与人事账号。人事不能重置运维/总经理密码，前端也会隐藏对应按钮。
> 总经理是只读的管理身份，**不建立员工档案、不占编制**（员工端接口会返回 403「该账号还没有员工档案」，属预期）。

登录名规则：2–20 位，以字母或数字开头，只允许字母、数字、`.`、`_`、`-`，不区分大小写唯一。

创建账号（`/app` → 账号与身份，仅人事/运维）：

1. 选择身份（员工 / 部门经理 / 财务经理 / 人事；运维还可选运维 / 总经理）
2. 填写登录名、姓名、初始密码，选择部门；可不填工号，系统自动建档并绑定
3. 账号创建后即可用「登录名 + 密码」登录，自动进入对应界面

> 登录名建议用工号或姓名拼音，例如 `chenyu`、`zhang.wei`、`hr0001`。

## 两种运行模式

| | 演示模式（默认） | 正式模式 |
| --- | --- | --- |
| 开关 | `AUTH_DEV_MODE=1` | `AUTH_DEV_MODE=0` |
| 验证码 | 接口返回 `devCode`，页面显示「演示模式验证码」，同时写日志 | 只通过 SMTP 发送，接口不返回验证码 |
| 未配置通道 | 记录日志并继续 | 返回 `502`，不会假装发送成功 |
| 演示账号 | 自动创建 | 不创建 |

> 要真正收到验证码，需要把 `.env` 中的 SMTP 填好，并把 `AUTH_DEV_MODE` 设为 `0`。

## 接入真实邮箱（SMTP）

复制 `.env.example` 为 `.env`，填写：

```ini
AUTH_DEV_MODE=0
OPERATOR_PASS=你的运维二级密码
COMPANY_MAILBOX=hr@your-company.com
SMTP_HOST=smtp.qq.com
SMTP_PORT=465
SMTP_SECURE=1
SMTP_USER=hr@your-company.com
SMTP_PASS=你的SMTP授权码
MAIL_FROM="智汇人事 <hr@your-company.com>"
```

- `SMTP_PASS` 是邮箱的**授权码 / 应用专用密码**，不是邮箱登录密码
- `COMPANY_MAILBOX` 留空时自动使用 `SMTP_USER`
- QQ 邮箱要求 `MAIL_FROM` 与 `SMTP_USER` 是同一个地址，否则会被拒信

先自检通道，再启动服务：

```powershell
npm run check-mail -- 收件邮箱@example.com
npm start
```

确认能收到测试邮件后，可切换到正式模式（页面不再显示验证码）：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\go-live.ps1
```

`.env`、`data/`、`node_modules/` 已写入 `.gitignore`，不要把授权码提交到版本库。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/meta` | 应用名、演示模式、公司总邮箱、邮箱通道状态、注册开关 |
| GET | `/api/health` | 存活检查 |
| POST | `/api/auth/code` | 发送登录验证码 `{purpose:'login', username}`（仅人事/运维） |
| POST | `/api/auth/login` | 登录，见下方两种 body |
| POST | `/api/auth/logout` | 退出并清除 Cookie |
| GET | `/api/auth/me` | 当前会话用户 |
| GET | `/api/admin/accounts` | 账号列表（人事/运维） |
| POST | `/api/admin/accounts/code` | 建号验证码 `{purpose:'create'}`（人事/运维，需登录） |
| POST | `/api/admin/accounts` | 创建账号 `{type, username, name?, password, secondPassword?, code}` |
| GET | `/api/employee/me` | 当前员工档案与假期余额 |
| PATCH | `/api/employee/me` | 员工自助修改联系方式/地址/紧急联系人（部门、职级、状态不可改） |
| GET | `/api/employee/attendance?month=YYYY-MM` | 我的考勤：记录、汇总、今日打卡、申诉 |
| POST | `/api/employee/attendance/punch` | 打卡 `{direction:'in'|'out'}` |
| POST | `/api/employee/attendance/appeals` | 考勤申诉 `{date, reason}` |
| GET/POST | `/api/employee/leaves` | 我的请假列表 / 提交申请 |
| POST | `/api/employee/leaves/:id/withdraw` | 撤回待审批申请 |
| GET | `/api/employee/salaries` | 工资条月份列表 |
| GET | `/api/employee/salaries/:month` | 某月工资条（仅已发放） |
| GET | `/api/notifications` | 我的通知 |
| POST | `/api/notifications/:id/read` · `/read-all` | 标记已读 |
| POST | `/api/auth/password` | 修改密码 `{currentPassword, newPassword}` |
| GET | `/api/manager/overview` | 经理团队概览：人数、今日出勤、待办、成员本月统计（不含薪资） |
| GET | `/api/manager/leaves?scope=pending\|all` | 团队请假与审批记录 |
| POST | `/api/manager/leaves/:id/approve` · `/reject` | 部门经理一审：通过转人事终审，驳回需填原因 |
| GET | `/api/manager/attendance?date=` · `?month=YYYY-MM` | 团队当日考勤 / 月度明细 |
| GET | `/api/manager/report?month=YYYY-MM` | 团队报表：结构、考勤、请假（不含薪资成本） |
| GET | `/api/manager/members/:id` | 团队成员档案（手机/邮箱脱敏，不含薪资） |
| GET | `/api/hr/overview` | 人事概览：在职/试用、今日出勤、待终审、本月薪资汇总、60 天内到期合同提醒 |
| GET/POST | `/api/hr/employees` | 员工名录（筛选/分页）/ 新建员工建档，自动生成工号并初始化假期 |
| GET/PATCH | `/api/hr/employees/:id` | 员工详情（考勤、余额、合同、异动、调薪历史）/ 全字段编辑（含部门、状态、紧急联系人） |
| POST | `/api/hr/employees/:id/terminate` | 办理离职：写离职日期并保留异动记录 |
| POST | `/api/hr/employees/import` | CSV 批量导入：`dryRun` 预检，错误返回行号与字段 |
| GET/POST | `/api/hr/employees/export` | 按筛选条件导出员工 CSV |
| GET/POST | `/api/hr/employees/:id/contracts` | 合同列表 / 新增或续签合同 |
| GET | `/api/hr/employees/:id/changes` | 员工异动记录（入职/调岗/调薪/合同/离职） |
| GET | `/api/hr/employees/:id/salary-standard` | 当前薪资标准与调薪历史 |
| POST | `/api/hr/employees/:id/salary-adjustments` | 提交调薪（记录调整前后标准、原因与生效日期） |
| POST | `/api/hr/employees/:id/transfer` | 调岗（至少变更部门或岗位，需填原因） |
| GET | `/api/hr/leaves?status=` | 全公司请假单与审批记录 |
| POST | `/api/hr/leaves/:id/approve` · `/reject` | 人事终审：通过扣减余额并通知，驳回需填原因 |
| GET | `/api/hr/attendance?month=` | 全员月度考勤汇总 + 异常清单 |
| POST | `/api/hr/attendance/fix` | 补录考勤（禁止未来日期） |
| POST | `/api/hr/attendance/remind` | 给指定日期的迟到/早退/缺卡员工批量发提醒 |
| GET | `/api/hr/payroll?month=` | 薪资核算表（未生成的显示为「待核算」估算） |
| POST | `/api/hr/payroll/run` | 生成本月工资记录（核算中） |
| POST | `/api/hr/payroll/:id/pay` | 发放工资条（发放后员工才可查看） |
| GET | `/api/hr/report?month=` | 人事报表：人员结构、考勤、请假、部门成本 |
| GET | `/api/hr/org` | 组织总览：部门树、岗位、人数 |
| GET/POST | `/api/hr/org/departments` | 部门列表 / 新建部门（同级重名 409、防环） |
| PATCH/DELETE | `/api/hr/org/departments/:id` | 编辑 / 删除部门（有下级、员工或岗位时拒绝删除） |
| GET/POST | `/api/hr/org/positions` | 岗位列表 / 新建岗位 |
| PATCH/DELETE | `/api/hr/org/positions/:id` | 编辑 / 删除岗位（有人使用时不支持改部门或删除） |
| GET/POST | `/api/hr/leave-types` | 假期类型列表 / 新建类型 |
| PATCH/DELETE | `/api/hr/leave-types/:code` | 编辑 / 删除类型（被引用时只能停用） |
| GET | `/api/hr/employees/:id/balances?year=` | 员工年度假期额度与调整日志 |
| POST | `/api/hr/employees/:id/balances/adjust` | 调整额度（需原因，写日志） |
| GET | `/api/ops/overview` | 运维概览：账号、在线会话、今日登录/失败/锁定、操作与薪资查看 |
| GET | `/api/gm/overview` | 总经理驾驶舱：人数与编制、成本与预算、出勤、离职、趋势、部门明细、风险计数 |
| GET | `/api/gm/risks` | 五类风险明细（合同到期、试用期、编制空缺、考勤异常、待办积压） |
| GET | `/api/gm/approvals` | 规则外事项：请假 > 3 天、调薪 ≥ 15%，附规则常量 |
| GET | `/api/gm/reports` | 经营报表：成本趋势、部门成本、人员结构（状态/职级/司龄/学历）、出勤、离职 |
| GET | `/api/gm/finance?year=` | 经济报告：逐月营业收入 / 人力成本 / 其他支出 / 盈亏 / 净利率、年度汇总与 「盈利·亏损」结论、年度对比、同比 |
| GET | `/api/notices` | 公司公告列表（所有登录账号；只返回已发布，含 `read` 已读状态与 `unread` 未读数） |
| POST | `/api/notices/:id/read` | 阅读公告并写入已读回执，返回正文 |
| POST | `/api/notices/read-all` | 全部标记已读 |
| GET | `/api/gm/notices` | 公告管理视图（总经理/运维）：全部状态、已读人数、统计与分类 |
| POST | `/api/gm/notices` | 发布公告 `{title,body,category,important,pinned}` |
| PATCH | `/api/gm/notices/:id` | 编辑公告（标题/正文/分类/重要/置顶） |
| POST | `/api/gm/notices/:id/withdraw` · `/republish` · `/pin` | 撤回 / 重新发布 / 置顶切换 |
| GET | `/api/ops/users` | 全部账号（含员工档案关联，不返回密码字段） |
| POST | `/api/ops/users/:id/status` | 启用 / 停用账号；停用立即失效全部会话，不能停用自己或最后一个运维 |
| GET | `/api/ops/roles` · `/api/ops/menus` | 角色定义 / 菜单分组与当前授权（兼容旧调用） |
| GET | `/api/ops/access` | 角色与菜单的完整访问控制数据（角色含 `menuKeys`、账号数） |
| POST | `/api/ops/roles` | 新建自定义角色 `{key,label,scope,desc,sort}` |
| PATCH/DELETE | `/api/ops/roles/:key` | 编辑 / 删除角色（内置角色与仍有账号使用的角色不可删） |
| PUT | `/api/ops/roles/:key/menus` | 整体替换角色菜单授权 `{menuKeys:[...]}`，事务写入 |
| POST | `/api/ops/menus` | 新建菜单 `{key,group,name,path,sort}` |
| PATCH/DELETE | `/api/ops/menus/:key` | 编辑 / 删除菜单（删除时级联清理所有角色授权） |
| GET | `/api/ops/dicts` | 数据字典（请假类型、员工状态、考勤状态、薪资状态、学历） |
| POST | `/api/ops/dicts/:code/items` | 新增字典项 |
| POST | `/api/ops/dict-items/:id/status` | 启用 / 停用字典项 |
| GET | `/api/ops/logs?kind=login\|operation` | 登录日志 / 操作审计日志（分页） |
| POST | `/api/ops/salary-view` | 查看员工工资条，必须填写 ≥6 字原因，写访问审计 |
| GET | `/api/ops/salary-access` | 薪资查看审计记录 |
| GET | `/api/hr/recruitment/summary` | 招聘概览：在招需求、候选人数、待面试、待入职、本月入职 |
| GET/POST | `/api/hr/recruitment/requisitions` | 招聘需求列表 / 新建需求（HR/ADMIN；经理只读本部门） |
| PATCH | `/api/hr/recruitment/requisitions/:id` | 暂停 / 恢复 / 关闭需求，编辑人数与薪资范围 |
| GET/POST | `/api/hr/recruitment/candidates` | 候选人列表 / 新增候选人（初始阶段「新简历」） |
| PATCH/POST | `/api/hr/recruitment/candidates/:id/stage` | 推进阶段：初筛 → 面试 → Offer → 已入职；任意阶段可淘汰 |
| POST | `/api/hr/recruitment/candidates/:id/interviews` | 安排面试 `{scheduledDate,scheduledTime,round,mode,location}` |
| PATCH | `/api/hr/recruitment/interviews/:id` | 回填面试结果 `{result,score,feedback}` |
| POST | `/api/hr/recruitment/candidates/:id/offer` | 发起 Offer（要求至少一轮面试通过） |
| POST | `/api/hr/recruitment/offers/:id/approve` · `/send` · `/accept` · `/reject` | Offer 审批 / 发送 / 候选人接受 / 拒绝 |
| GET | `/api/hr/recruitment/onboardings` | 待入职清单（Offer 接受后自动生成） |
| POST | `/api/hr/recruitment/onboardings/:id/onboard` | 办理入职 `{hireDate,deptId}`：建员工档案、合同、假期余额，需求 `filled+1`，重复调用幂等 |
| GET | `/api/hr/probation` | 试用期评估列表（HR/ADMIN 全量，经理看直属，员工只看本人） |
| POST | `/api/hr/probation/:employeeId/reviews` | 提交 30/60/90 天自评或上级评价 |
| POST | `/api/hr/probation/:employeeId/decision` | 人事转正决策：`通过` 置为在职并写异动，`延长` / `不通过` 保留试用 |
| GET/POST | `/api/hr/contracts/templates` | 合同模板列表 / 新建模板（正文支持 `{{占位符}}`） |
| PATCH | `/api/hr/contracts/templates/:id` | 编辑合同模板 |
| POST | `/api/hr/contracts/:id/render` | 按模板渲染合同正文 `{templateId,values}` |
| GET | `/api/hr/contracts/:id/document` | 读取已生成的合同正文 |
| POST | `/api/hr/contracts/:id/renew` | 续签：旧合同置「已续签」，写新合同与员工合同字段 |
| GET | `/api/hr/my/contracts` | 员工查看本人合同 |
| GET | `/api/hr/tasks` | 待办任务中心：合同到期 30/15/7 天、试用期评估、入职清单，按角色过滤 |
| POST | `/api/hr/tasks/:id/done` | 完成任务 |

登录 body：

```jsonc
// 普通员工 / 经理：账号登录
{ "identity": "employee", "channel": "password", "username": "chen", "password": "Admin@123" }

// 人事：邮箱登录（密码或验证码）或账号登录
{ "identity": "hr", "channel": "email", "email": "hr@company.com", "username": "hr", "mode": "password", "password": "..." }
{ "identity": "hr", "channel": "email", "email": "hr@company.com", "username": "hr", "mode": "code", "code": "123456" }
{ "identity": "hr", "channel": "password", "username": "hr", "password": "..." }

// 运维：在人事基础上任何入口都要带二级密码
{ "identity": "ops", "channel": "password", "username": "admin", "password": "...", "secondPassword": "..." }
```

约定：

- 成功：`{ "ok": true, ... }`；失败：`{ "ok": false, "error": { "code", "message", "field?", "retryAfter?" } }`
- 登录 / 创建成功后只通过 `Set-Cookie: zhihui_sid=...` 下发会话（HttpOnly、SameSite=Lax、7 天），响应体不含 token
- 公开注册接口返回 `403 REGISTRATION_CLOSED`

## 安全设计

- 密码：scrypt（N=16384, r=8, p=1），每用户独立 salt；二级密码同样 scrypt 存储
- 验证码：6 位数字，HMAC-SHA256 后入库，5 分钟过期、一次性消费、最多 5 次尝试
- 限流：同一用途 60 秒冷却、5 次/小时；同 IP 30 次/小时
- 登录锁定：主密码或二级密码连续 5 次错误锁定 15 分钟；账号不存在与密码错误统一返回 401
- 身份校验：`identity` 必填且必须是 `employee / hr / ops`，账号角色不在该身份范围内返回 403（`field: identity`）
- 邮箱入口：必须匹配 `COMPANY_MAILBOX`，且身份为 HR / ADMIN；普通员工身份不允许邮箱入口
- 二级密码：仅 `identity=ops` 的登录强制校验，缺失 400、错误 401 并计入锁定
- 会话：数据库只存 token 的 SHA-256，Cookie 不可被 JS 读取
- 请求：POST 校验 `Origin`、JSON body 限 16KB
- 响应头：CSP（`script-src 'self'`，无内联脚本）、`X-Frame-Options: DENY`、`nosniff` 等

## 测试

```powershell
npm test
```

- `test/auth.test.js`：19 项接口行为（用户名登录、身份匹配、邮箱入口限制、公司邮箱校验、运维二级密码、建号流程、重复登录名、权限、锁定、冷却、注册关闭、退出）
- `test/channels.test.js`：2 项通道行为（真实 SMTP mock 收到邮件、未配置通道 502）
- `test/employee.test.js`：11 项员工域行为（档案、考勤、打卡、请假、工资条、通知、申诉、改密、建号自动建档案、自助修改联系信息、未登录 401）
- `test/manager.test.js`：9 项经理域行为（团队概览无薪资、待审仅团队、通过转人事终审、驳回必填原因、团队考勤、报表无成本、档案脱敏、跨部门 403、角色门禁）
- `test/hr.test.js`：17 项人事域行为（概览、名录筛选分页、详情/404、档案修改校验、离职、终审扣余额、驳回必填原因、考勤汇总与补录、薪资核算/发放/工资条可见性、报表含成本、角色门禁、调薪记录、考勤申诉处理、合同新签、离职办理、异常批量提醒）
- `test/hr-lifecycle.test.js`：5 项员工全生命周期行为（新增建档与假期初始化、全字段编辑/调岗/调薪、合同续签、批量导入预检与行级错误、离职异动）
- `test/org-admin.test.js`：5 项组织维护行为（部门树与岗位种子、增改与重名冲突、改名联动员工、防环与删除约束、角色门禁）
- `test/leave-config.test.js`：5 项假期配置行为（默认类型、类型增改与编码校验、新员工按配置初始化、额度调整与留痕、引用类型不可删）
- `test/ops.test.js`：9 项运维域行为（概览、账号列表与脱敏、角色/菜单/字典、非运维门禁、停用即禁止登录、不能停用自己、字典增删改、登录与操作日志、薪资查看原因校验与审计写入）
- `test/ops-access.test.js`：6 项角色菜单访问控制行为（种子角色/菜单与初始授权、角色增改与重复标识、授权整体替换与非法菜单拒绝、菜单增改与重名、删除菜单级联清理授权、内置/在用角色删除保护、变更写审计）
- `test/ai.test.js`：8 项助手行为（未登录 401、员工查年假余额、员工查薪资被拒且无金额、本月考勤统计、人事薪资概览、部门人数、空问题与超长问题、未识别问题返回帮助而非编造）
- `test/gm.test.js`：9 项总经理端行为（二级密码校验、驾驶舱人数/成本/预算/风险、规则外审批、经营报表、经济报告的月度收支与年度汇总、人事与员工越权 403、不能进运维与人事写接口、只有运维能建总经理账号、其他角色不受影响）
- `test/notice.test.js`：6 项公告行为（未登录 401、发布参数校验、全角色可见与已读状态、标记已读与阅读回执、置顶排序/编辑/撤回/重新发布、非总经理发布与管理人员 403）
- `test/talent-recruitment.test.js`：1 项招聘闭环（需求 → 候选人 → 面试通过 → Offer 审批/发送/接受 → 入职建档案与合同、需求招满关闭、重复入职幂等、员工越权 403）
- `test/talent-probation.test.js`：2 项试用期行为（新建试用员工自动生成 30/60/90 评估、自评/上级评价/人事决策后转正并写异动、员工只能看本人评估）
- `test/talent-contract.test.js`：2 项合同行为（到期任务 30/15/7 天幂等生成、续签旧合同置已续签、模板占位符渲染）

> 若运行环境限制子进程（如部分沙箱），`node --test` 可能报 `spawn EPERM`；`npm test` 已改为直接执行十七个测试文件，共 120 项。

## 页面

| 路径 | 说明 |
| --- | --- |
| `/login` | 账号 + 密码登录，按账号角色自动进入对应工作台；运维/总经理另需二级密码；「忘记密码」用工号 + 身份证号验证后重设；无注册入口、无邮箱入口 |
| `/accounts` | 旧版账号管理页（保留兼容）；新流程在 `/app` 的「账号与身份」页，仅人事/运维可见，可创建账号、重置密码 |
| `/account` | 会话校验、账号信息、退出登录；人事/运维/总经理显示「账号管理」入口 |
| `/app` | 员工工作台（需登录，按账号角色渲染菜单与数据范围） |
| `/ops` | 运维控制台（仅运维）：账号、角色菜单、字典、日志、薪资审计 |

验证码有效期为 5 分钟；「获取验证码」按钮有 60 秒倒计时。

## 员工工作台（/app）

登录成功后进入 `/app`（也可从账号页点「进入员工工作台」）。工作台在服务端校验 `zhihui_sid` 会话，未登录会跳回 `/login?next=%2Fapp`。

- 角色来自登录账号，决定侧边栏菜单、数据范围与可执行操作
- 顶栏显示「演示数据」标识；Tweaks 面板只读展示当前登录角色
- **我的工作台 / 我的考勤 / 我的请假 / 我的薪资**已接真实接口（`public/hrms/js/live.js`）：打卡、请假提交与撤回、考勤申诉、工资条、通知、修改密码都会写库
- **经理端**已接真实接口（`public/hrms/js/manager.js`）：团队概览、团队请假一审、团队考勤与成员列表；工作台与报表不显示任何薪资/成本数据，员工档案抽屉不出现「薪资」Tab
- **人事端**已接真实接口（`public/hrms/js/hr.js`）：概览、员工名录/详情、员工新增与全字段编辑、合同续签、调岗/转正、离职、调薪、CSV 批量导入与导出、组织部门与岗位维护、假期类型与员工额度调整、请假终审；考勤汇总与薪资核算改由财务经理使用同一套接口（只读/发放），人事侧栏不再展示考勤与薪资
- 员工批量导入支持先「校验」再「确认导入」，行级错误会带行号返回；工号由服务端按 `ZH` + 4 位序号生成，新增员工只建档、不自动创建登录账号
- 组织页可新增/编辑/删除部门与岗位；部门改名会同步员工档案，存在下级/员工/岗位时禁止删除，岗位有人使用时禁止改部门或删除
- 员工档案抽屉可查看合同记录与异动时间线，并在「假期额度」Tab 按年度查看、调整余额（写入调整日志）
- 人事端页面仍保留少量演示图表（如学历/司龄分布），成本、出勤、请假等关键口径取真实数据
- **运维端**已接真实接口（`/ops` 控制台 + `public/js/ops.js`）：账号启用/停用、角色与菜单完整 CRUD、角色菜单权限矩阵、数据字典项维护、登录/操作日志、薪资查看审计；角色/菜单/授权落库并写审计，工作台系统设置页右上角有「运维控制台」入口
- **总经理端**已接真实接口（`public/hrms/js/gm.js` + `server/gm.js`）：经营驾驶舱（结论条、6 张 KPI、成本趋势 vs 预算、经营收支近 6 个月、本月盈亏、部门人效、5 类风险）、组织与人才、审批决策（仅规则外：请假 > 3 天、调薪 ≥ 15%）、**经济报告**（逐月收入/支出/盈亏双柱+盈亏线、盈亏月历、年度对比、支出与人员结构、月度明细表、年度切换，可导出 CSV）；全部只读，不显示任何个人工资条，也没有系统设置入口
- **公司公告**已接真实接口（`public/hrms/js/notice.js` + `server/notice.js`）：总经理/运维在「公告管理」发布、编辑、置顶、撤回、重新发布，可看每条的已读人数与整体阅读率；发布后全部账号（员工/经理/人事/运维/总经理）在侧栏「公司公告」与各角色工作台卡片刻看到，未读有红点，打开即写已读回执
- 侧栏「系统设置」中的账号/日志表格为视觉保留的演示数据，真实数据以 `/ops` 控制台为准
- 静态文件位于 `public/hrms/`，会话入口与 CSP 在 `server/index.js`

## 组织与权限改版（部门经理 / 财务 / 员工培训）

2026-11-27 按「总经理对接部门经理、绩效归部门、考勤薪资归财务」调整：

- **登录自动路由**：登录页去掉身份选择、邮箱入口与邮箱验证码；账号角色决定进入哪个工作台。运维/总经理仍校验二级密码（缺失返回 `428 SECOND_PASSWORD_REQUIRED`，字段 `secondPassword`）。
- **忘记密码**：`POST /api/auth/forgot/verify`（工号 + 身份证号）→ 返回一次性 token（10 分钟有效，库中存 sha256）→ `POST /api/auth/forgot/reset` 重设密码并清空该账号全部会话。
- **部门经理工作台**（`/api/people/*` + `public/hrms/js/people.js`）：团队概览、30 天排班表（点格改班次、按天批量排班）、目标绩效（季度目标、进度更新、成员评价）、培训管理（建课程/场次、看名单、完成登记）、招聘进展、试用期评估、请假审批。部门范围含下级组，例如研发部经理可管前端/后端/测试组。
- **财务经理（FINANCE）**：全公司考勤与薪资、统计报表；同时作为部门经理管理财务部排班/绩效/培训。后端 `requireHr` 对 FINANCE 只放行 `attendance / payroll / salary / report / employees`，合同、异动、入转调离、导入导出均 403。
- **人事经理（HR）**：聚焦招聘、入职与试用、员工档案、组织、账号与身份、培训；不再展示考勤与薪资入口。建号时可选身份与部门，员工不存在则自动建档并绑定（`createAccount` 不再要求邮箱验证码）。
- **员工端**：「我的培训」按部门可见——全公司课程 + 本部门课程 + 上级部门课程（研发子组可见研发部课程），因此不同部门内容不同；「我的目标」查看本人季度目标与进度。
- **总经理端**：只读经营驾驶舱、组织与人才、招聘进展、试用期概览、审批决策、经济报告、公告；新增「培训管理」入口，用于查看全公司培训名单并登记经理级成绩。**不展示团队学时统计**。

### 2026-11-27 第二轮调整（登录页 / 建号 / 培训可见性 / 招聘隔离）

- **忘记密码独立页**：`/forgot`（`forgot.html` + `forgot.js` + `forgot.css`），登录页只保留「忘记密码」链接；两步验证（工号 + 身份证 → 新密码），成功后清空该账号所有会话。登录页移除演示模式区块。
- **账号身份合并**：人事建号时身份只保留「普通员工 / 部门经理」；部门经理按所选部门自动推导权限——人力资源部 → HR、财务部 → FINANCE、其他部门 → MANAGER。账号列表统一显示「部门经理 · 人事 / 财务」。
- **培训名单可见性**：部门经理只能看到本部门树内、非经理级、非本人的报名并可登记；经理级（HR/FINANCE/MANAGER 等）报名仅总经理/运维可见，且只能由总经理登记并填写 0–100 成绩。员工只能看自己的报名。
- **招聘按部门隔离**：招聘需求、候选人、待入职与汇总都按部门树过滤；部门经理/财务经理只能看到本部门及下级组的招聘，HR/总经理/运维可见全公司。FINANCE 也可查看本部门招聘进展。
- **总经理培训入口**：总经理新增「培训管理」，可查看全公司场次名单并登记经理级成绩。

### 2026-11-27 第三轮调整（课程内容 / 播放页 / 报名人数）

- **课程内容**：新建课程或点课程卡片上的「编辑」，可填视频或文档链接（`http(s)://` 或 `/` 开头）。支持 MP4/WebM 直链、YouTube / Bilibili / Vimeo 视频页，以及内部文档地址。
- **本地视频**：课程表单新增「上传本地视频」，支持 mp4 / m4v / webm / ogg / ogv / mov，单文件上限 500MB；选择后先 `POST /api/people/training/upload`，后端流式写入 `uploads/` 并把返回的 `/uploads/...` 存为课程内容。也可以把文件放进 `uploads/` 后，在链接框直接填 Windows 路径（如 `E:\web_program\uploads\vedio_1.mp4`）或 `file:///` 地址，后端会转成 `/uploads/文件名`。`/uploads/*` 需登录访问，支持 Range，视频可拖动进度条。上传目录可用 `UPLOAD_DIR` 覆盖。
- **播放页**：点击有内容的课程卡片跳转 `/learn?id=<课程ID>`（`learn.html` + `learn.js` + `learn.css`），独立播放界面展示视频 / 内嵌页面、课程说明与场次；顶部与标题上方都有「返回培训管理」，从工作台进入时优先用浏览器返回以保留所在页面。无内容时给出补充提示。
- **B 站分 P**：导入 `bilibili.com/video/BV...?p=128` 这类链接时会自动转成 `player.bilibili.com/player.html?bvid=...&page=128`，直接播放对应分 P；播放页 CSP 单独放行 B 站 / YouTube / Vimeo 的 `frame-src` 与外链 `media-src`，否则 iframe 会被默认策略拦截成空白。
- **报名人数**：培训负责人（部门经理 / 财务经理 / 人事 / 总经理）的课程卡片显示「报名 N / 容量 M 人」与场次数，随报名实时更新，用于安排场地；普通员工看不到汇总人数。
- **课程维护**：`PATCH /api/people/training/courses/:id` 支持修改课程链接；`GET /api/people/courses/:id` 提供播放页数据。`training_courses` 新增 `content_url`、`content_kind`，旧库启动时自动补列。
- **演示内容**：系统种子课程自动补本地示例页 `/training/demo.html`，未上传内容的课程也能直接演示「点课程 → 播放」。

新增表：`password_reset_tokens`、`perf_cycles / perf_goals / perf_checkins / perf_reviews`、`training_courses / training_sessions / training_enrollments`、`shift_schedules`。演示数据会补 2026Q4 目标、3 门公司课 + 4 门部门课、当月排班。

验证脚本：`app/test/.people-write.mjs`（22 项写入闭环）、`app/test/.ui-people.mjs`（旧版页面冒烟）、`app/test/.verify-r2.mjs`（本轮 4 项规则 37 项断言）、`app/test/.ui-r2.mjs`（总经理培训 / 账号合并 / 忘记密码页面冒烟）。

### 2026-11-27 第四轮调整（P0 八项）

- **编制校验**：新建招聘需求时按部门树（含下级组）汇总编制、在职与在招占用；超编返回 409 并要求填写 4–120 字超编原因走特批，需求标记 `overPlan`；办理入职时再次校验，避免「先招后超」。接口：`GET /api/hr/recruitment/establishment`。
- **合同批量签署**：HR 在「入职与试用 → 合同任务」点「批量签署」，按部门一次为在职/试用员工生成合同（单次上限 100 人），跳过已有生效合同，自动生成 `HT-年份-B日期-序号` 编号并渲染模板。接口：`POST /api/hr/contracts/batch`。
- **人才库**：招聘页新增「人才库」，维护候选人手机号、岗位、期望薪资、技能与联系状态；可将人才推荐到当前招聘需求，直接生成「新简历」候选人。接口：`GET/POST /api/hr/talent-pool`、`PATCH /:id`、`POST /:id/invite`。
- **福利管理**：HR/ADMIN 建福利计划（全员或指定部门、月度/年度、金额），按部门树批量参保、查看名单、办理退出；员工在「我的福利」只看启用计划与自己的状态，不暴露参保人数。接口：`/api/hr/benefits*`。
- **招聘报表**：按需求统计候选、面试、Offer、到岗与各环节转化率、平均到岗天数；HR/GM 看全公司，经理/财务看本部门树。接口：`GET /api/hr/recruitment/report`。
- **自定义报表**：选数据源（员工 / 考勤 / 薪资 / 招聘 / 培训）与字段，保存后可反复运行、导出 CSV；字段白名单与敏感字段拦截，部门过滤含一级子部门，单次最多 500 行。接口：`/api/hr/reports/custom*`。
- **我的待办**：侧栏「我的待办」聚合请假审批、试用期评估、合同到期、考勤申诉与 HR 任务；员工只能看到自己的试用期自评，经理看本部门树，HR/总经理看全量。接口：`GET /api/people/tasks`。
- **电子档案完整度**：员工抽屉新增「电子档案」Tab，按基本信息、身份证、学历、住址、紧急联系人、劳动合同、入职登记 7 项计算完整度，列出待补项；仅 HR/ADMIN 可见。

新增表：`talent_pool`、`benefit_plans`、`benefit_enrollments`、`custom_reports`；`recruitment_requisitions` 增 `over_plan`、`override_reason`（启动自动补列）。

测试：`talent-establishment.test.js`、`talent-batch-contract.test.js`、`talent-pool.test.js`、`talent-benefits.test.js`、`talent-report.test.js`、`reporting.test.js`、`tasks.test.js`。全部 `npm test` 通过。

## P0 人才模块（招聘 / 试用期 / 合同任务）

对应《聚才林架构解读与功能增强分析》的 P0 建议，覆盖「选人 → 用人 → 留人」的最小闭环。入口在侧栏：

- **招聘管理**（HR / ADMIN / 经理只读本部门 / 总经理只读）：招聘概览、需求横条、五列候选人看板（新简历 / 初筛 / 面试 / Offer / 已入职）；点候选人打开抽屉，可推进阶段、安排面试、回填结果、发起 Offer；Offer 需先审批再发送，候选人接受后自动进入「待入职」。
- **入职与试用**（HR / ADMIN；经理看团队；员工看本人）：四个 Tab —— 待入职、试用期、合同任务、合同模板。
  - 待入职：办理入职（选部门、入职日期），系统建员工档案（状态「试用」）、生成合同编号与三年期合同、初始化假期余额、需求 `filled+1` 并在招满时自动关闭。
  - 试用期：30/60/90 天三段评估，员工自评 → 直属上级评价 → 人事决策；通过后员工转「在职」并写异动。
  - 合同任务：到期前 30/15/7 天自动进入任务中心，可续签或标记完成。
  - 合同模板：内置「标准劳动合同（固定期限）」，正文用 `{{employeeName}}`、`{{position}}`、`{{startDate}}` 等占位符，渲染后可打印。
- **任务中心 / 通知**：合同到期、试用期评估、入职清单统一写入 `hr_tasks`，在「入职与试用 → 合同任务」集中处理；任务指派到具体员工账号时，通过铃铛发送站内通知。

权限：HR / ADMIN 全量；MANAGER 仅本部门需求与候选人、直属下级的试用期评价；EMPLOYEE 仅本人试用期与合同；所有写操作写 `operation_logs`（动作前缀 `recruitment.*`、`probation.*`、`contract.*`、`task.*`）。

数据设计：只新增表，不改 `employees` / `employee_contracts` 结构；Offer 接受不直接建员工，先写 `hire_onboardings`，实际入职当天才建档案；任务用 `hr_tasks.dedupe_key` 唯一约束保证幂等。

10 分钟演示路径：招聘管理建需求 → 加候选人 → 初筛/面试 → 安排面试并回填「通过」→ 发 Offer → 审批 → 发送 → 接受 → 待入职办理入职 → 试用期提交自评/上级评价 → 转正 → 合同任期续签 → 工作台待办减少。

## 与后续 HRMS 的衔接

- 当前 `users` 表独立于员工档案；接入 Spring Boot 后可将 `users` 映射到 `sys_user`，`employee` 通过 `user_id` 关联
- 角色沿用设计文档：`ADMIN / HR / MANAGER / EMPLOYEE`，并新增只读角色 `GM`（总经理）与 `FINANCE`（财务经理）；登录身份由账号角色自动决定，不再由登录页选择
- 会话 Cookie 名保持 `zhihui_sid`，工作台直接复用，无需二次登录
- 工作台菜单、页面骨架已按设计文档 V1 落地；员工端、经理端、人事端、总经理端、运维端均已接真实接口
- 账号管理后续可补：批量导入、人事重置密码、账号操作审计查询；总经理端后续可补：预算录入界面、个人工资条的审计查看、报表 PDF 与订阅

## 已知限制

- 认证、账号管理、员工端、经理端、人事端、财务端、总经理端核心流程均已完成；人事端仍有少量演示位（学历/司龄图表、档案 PDF），组织部门/岗位与假期类型/额度已接后端
- 部门经理/财务的排班、目标绩效、培训已接 `/api/people/*`；经理工作台首页仍有少量演示图表，关键数字（团队人数、待审、出勤）取真实数据
- 培训课程按「全公司 + 本部门 + 上级部门」可见；课程内容本身仍由部门经理/HR 维护，没有外部课程平台对接
- 总经理端全部只读：不提供个人工资条、档案编辑、算薪、建号、系统设置；二级密码与运维共用 `OPERATOR_PASS`
- 运维端账号、角色、菜单、字典、日志、薪资审计均已接真实数据；自定义角色当前作为权限模板维护，登录账号仍使用四类内置角色 + 总经理（建号类型尚未开放自定义角色）
- 角色菜单矩阵是访问控制的配置源；页面路由与服务端权限仍按内置角色校验，避免自定义配置绕过鉴权
- 工作台的「AI 助手」已接 `/api/ai/chat`，基于 SQLite 实时数据做规则式问答（假期余额、考勤统计、待办审批、部门人数、薪资概览），不调用外部大模型；写操作仍在对应页面完成
- 未做浏览器截图回归；界面验证以 jsdom 交互测试与接口测试为主
- 演示模式验证码显示在页面，仅用于本地开发，请勿在生产开启
