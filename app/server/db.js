'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

/**
 * 账号模型（集中建号）：
 * - username：登录名，唯一，由人事创建时指定
 * - email / phone：历史字段，仅保留兼容；不再用于登录
 * - 邮箱登录只对 HR / ADMIN 开放，且邮箱是配置里的公司总邮箱
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  username        TEXT UNIQUE,
  email           TEXT UNIQUE,
  phone           TEXT UNIQUE,
  name            TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'EMPLOYEE',
  password_hash   TEXT NOT NULL,
  second_password_hash TEXT,
  status          TEXT NOT NULL DEFAULT 'active',
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    INTEGER,
  last_login_at   INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS verification_codes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  channel     TEXT NOT NULL,
  identifier  TEXT NOT NULL,
  purpose     TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  consumed_at INTEGER,
  created_at  INTEGER NOT NULL,
  ip          TEXT
);

CREATE INDEX IF NOT EXISTS idx_codes_lookup
  ON verification_codes (channel, identifier, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_codes_ip
  ON verification_codes (ip, created_at DESC);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip         TEXT,
  user_agent TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id, expires_at);

CREATE TABLE IF NOT EXISTS auth_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  event      TEXT NOT NULL,
  channel    TEXT,
  identifier TEXT,
  user_id    INTEGER,
  ip         TEXT,
  detail     TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_time ON auth_events (created_at DESC);

/* ---------- 员工域 ---------- */

CREATE TABLE IF NOT EXISTS employees (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  emp_no       TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  dept_id      TEXT NOT NULL DEFAULT '0',
  dept_name    TEXT NOT NULL DEFAULT '未分配',
  position     TEXT NOT NULL DEFAULT '待分配',
  level        TEXT,
  status       TEXT NOT NULL DEFAULT '在职',
  hire_date    TEXT,
  phone        TEXT,
  email        TEXT,
  address      TEXT,
  emergency_name  TEXT,
  emergency_rel   TEXT,
  emergency_phone TEXT,
  gender       TEXT,
  birthday     TEXT,
  education    TEXT,
  id_card      TEXT,
  contract_no    TEXT,
  contract_type  TEXT,
  contract_start TEXT,
  contract_end   TEXT,
  leave_date     TEXT,
  note           TEXT,
  manager_id   INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  base_salary  REAL NOT NULL DEFAULT 0,
  post_salary  REAL NOT NULL DEFAULT 0,
  allowance    REAL NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS attendance_records (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id  INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date    TEXT NOT NULL,
  check_in     TEXT,
  check_out    TEXT,
  status       TEXT NOT NULL DEFAULT '正常',
  late_minutes INTEGER NOT NULL DEFAULT 0,
  early_minutes INTEGER NOT NULL DEFAULT 0,
  note         TEXT,
  source       TEXT NOT NULL DEFAULT 'device',
  in_lat       REAL,
  in_lng       REAL,
  in_place     TEXT,
  out_lat      REAL,
  out_lng      REAL,
  out_place    TEXT,
  UNIQUE (employee_id, work_date)
);
CREATE INDEX IF NOT EXISTS idx_attendance_month ON attendance_records (employee_id, work_date);

CREATE TABLE IF NOT EXISTS leave_applies (
  id          TEXT PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,
  start_date  TEXT NOT NULL,
  end_date    TEXT NOT NULL,
  days        REAL NOT NULL,
  half        TEXT,
  reason      TEXT NOT NULL,
  status      TEXT NOT NULL,
  applied_at  TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_leaves_employee ON leave_applies (employee_id, created_at DESC);

CREATE TABLE IF NOT EXISTS leave_approvals (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  apply_id      TEXT NOT NULL REFERENCES leave_applies(id) ON DELETE CASCADE,
  step          INTEGER NOT NULL,
  role          TEXT NOT NULL,
  approver_name TEXT,
  action        TEXT NOT NULL DEFAULT '待处理',
  comment       TEXT,
  acted_at      TEXT
);
CREATE INDEX IF NOT EXISTS idx_approvals_apply ON leave_approvals (apply_id, step);

CREATE TABLE IF NOT EXISTS leave_balances (
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  year        INTEGER NOT NULL,
  type        TEXT NOT NULL,
  total       REAL NOT NULL DEFAULT 0,
  used        REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (employee_id, year, type)
);

CREATE TABLE IF NOT EXISTS salary_records (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id          INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  month                TEXT NOT NULL,
  base                 REAL NOT NULL DEFAULT 0,
  post                 REAL NOT NULL DEFAULT 0,
  perf                 REAL NOT NULL DEFAULT 0,
  allowance            REAL NOT NULL DEFAULT 0,
  overtime             REAL NOT NULL DEFAULT 0,
  attendance_deduction REAL NOT NULL DEFAULT 0,
  leave_deduction      REAL NOT NULL DEFAULT 0,
  social               REAL NOT NULL DEFAULT 0,
  fund                 REAL NOT NULL DEFAULT 0,
  tax                  REAL NOT NULL DEFAULT 0,
  gross                REAL NOT NULL DEFAULT 0,
  net                  REAL NOT NULL DEFAULT 0,
  status               TEXT NOT NULL DEFAULT '待核算',
  paid_at              TEXT,
  UNIQUE (employee_id, month)
);
CREATE INDEX IF NOT EXISTS idx_salary_month ON salary_records (month, status);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,
  read_at    TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notices (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  title          TEXT NOT NULL,
  body           TEXT NOT NULL,
  category       TEXT NOT NULL DEFAULT 'general',
  important      INTEGER NOT NULL DEFAULT 0,
  pinned         INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'published',
  publisher_id   INTEGER,
  publisher_name TEXT,
  publisher_role TEXT,
  published_at   TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_notices_status ON notices (status, pinned, published_at);

CREATE TABLE IF NOT EXISTS notice_reads (
  notice_id INTEGER NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at   TEXT NOT NULL,
  PRIMARY KEY (notice_id, user_id)
);

CREATE TABLE IF NOT EXISTS attendance_appeals (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date   TEXT NOT NULL,
  reason      TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT '待处理',
  handled_by  TEXT,
  handled_at  TEXT,
  result      TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_appeals_employee ON attendance_appeals (employee_id, work_date);

CREATE TABLE IF NOT EXISTS salary_access_logs (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  viewer_user_id     INTEGER NOT NULL REFERENCES users(id),
  target_employee_id INTEGER NOT NULL REFERENCES employees(id),
  month              TEXT,
  reason             TEXT,
  created_at         INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS operation_logs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id     INTEGER,
  actor_name   TEXT,
  actor_role   TEXT,
  action       TEXT NOT NULL,
  target_type  TEXT,
  target_id    TEXT,
  detail       TEXT,
  ip           TEXT,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oplogs_time ON operation_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS dict_types (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  remark      TEXT,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dict_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  type_code   TEXT NOT NULL REFERENCES dict_types(code) ON DELETE CASCADE,
  label       TEXT NOT NULL,
  value       TEXT NOT NULL,
  sort        INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'active',
  created_at  INTEGER NOT NULL,
  UNIQUE (type_code, value)
);

CREATE TABLE IF NOT EXISTS attendance_rules (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  work_start    TEXT    NOT NULL DEFAULT '09:00',
  work_end      TEXT    NOT NULL DEFAULT '18:00',
  late_buffer   INTEGER NOT NULL DEFAULT 5,
  missing_days  INTEGER NOT NULL DEFAULT 3,
  method        TEXT    NOT NULL DEFAULT 'Wi-Fi + GPS 双校验',
  updated_at    INTEGER,
  updated_by    INTEGER
);

INSERT OR IGNORE INTO attendance_rules (id) VALUES (1);

CREATE TABLE IF NOT EXISTS employee_contracts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id  INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  contract_no  TEXT NOT NULL,
  type         TEXT NOT NULL DEFAULT '固定期限',
  start_date   TEXT NOT NULL,
  end_date     TEXT,
  status       TEXT NOT NULL DEFAULT '生效中',
  signed_at    TEXT,
  remark       TEXT,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_contracts_employee
  ON employee_contracts (employee_id, start_date DESC);

CREATE TABLE IF NOT EXISTS employee_changes (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id    INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL,
  summary        TEXT NOT NULL,
  detail         TEXT,
  reason         TEXT,
  effective_date TEXT,
  operator_id    INTEGER,
  operator_name  TEXT,
  created_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_changes_employee
  ON employee_changes (employee_id, created_at DESC);

CREATE TABLE IF NOT EXISTS salary_adjustments (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id     INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  before_base     REAL NOT NULL DEFAULT 0,
  before_post     REAL NOT NULL DEFAULT 0,
  before_allowance REAL NOT NULL DEFAULT 0,
  base            REAL NOT NULL DEFAULT 0,
  post            REAL NOT NULL DEFAULT 0,
  allowance       REAL NOT NULL DEFAULT 0,
  reason          TEXT NOT NULL,
  effective_date  TEXT NOT NULL,
  operator_id     INTEGER,
  operator_name   TEXT,
  created_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_salary_adjust_employee
  ON salary_adjustments (employee_id, effective_date DESC);

CREATE TABLE IF NOT EXISTS budgets (
  month       TEXT PRIMARY KEY,
  amount      REAL NOT NULL,
  note        TEXT,
  updated_at  INTEGER NOT NULL
);

-- 经营收支（总经理经济报告）：按月记录营业收入、人力成本与其他支出
CREATE TABLE IF NOT EXISTS finance_monthly (
  month          TEXT PRIMARY KEY,
  revenue        REAL NOT NULL DEFAULT 0,
  labor_cost     REAL NOT NULL DEFAULT 0,
  other_expense  REAL NOT NULL DEFAULT 0,
  note           TEXT,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS departments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  parent_id  TEXT NOT NULL DEFAULT '0',
  manager_id INTEGER,
  sort       INTEGER NOT NULL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_departments_name
  ON departments (name, parent_id);

CREATE TABLE IF NOT EXISTS positions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  dept_id    TEXT NOT NULL DEFAULT '0',
  level      TEXT,
  status     TEXT NOT NULL DEFAULT 'active',
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_positions_name
  ON positions (name, dept_id);

CREATE TABLE IF NOT EXISTS leave_types (
  code           TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  paid           INTEGER NOT NULL DEFAULT 1,
  annual_days    REAL NOT NULL DEFAULT 0,
  min_unit       REAL NOT NULL DEFAULT 0.5,
  requires_proof INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'active',
  sort           INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS leave_balance_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id   INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  year          INTEGER NOT NULL,
  type          TEXT NOT NULL,
  before_total  REAL NOT NULL,
  before_used   REAL NOT NULL,
  after_total   REAL NOT NULL,
  after_used    REAL NOT NULL,
  reason        TEXT NOT NULL,
  operator_id   INTEGER,
  operator_name TEXT,
  created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_leave_balance_logs
  ON leave_balance_logs (employee_id, year, id DESC);

/* ---------- 运维端：角色 / 菜单 / 授权 ---------- */

CREATE TABLE IF NOT EXISTS roles (
  key         TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  scope       TEXT NOT NULL DEFAULT '仅本人',
  description TEXT,
  builtin     INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'active',
  sort        INTEGER NOT NULL DEFAULT 99,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS menus (
  key         TEXT PRIMARY KEY,
  group_name  TEXT NOT NULL,
  group_sort  INTEGER NOT NULL DEFAULT 0,
  name        TEXT NOT NULL,
  path        TEXT NOT NULL,
  sort        INTEGER NOT NULL DEFAULT 99,
  status      TEXT NOT NULL DEFAULT 'active',
  builtin     INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS role_menus (
  role_key TEXT NOT NULL REFERENCES roles(key) ON DELETE CASCADE,
  menu_key TEXT NOT NULL REFERENCES menus(key) ON DELETE CASCADE,
  PRIMARY KEY (role_key, menu_key)
);

CREATE INDEX IF NOT EXISTS idx_role_menus_menu ON role_menus (menu_key);

/* ---------- 选人与育人（P0）：招聘 / 试用期 / 合同任务 ---------- */
CREATE TABLE IF NOT EXISTS recruitment_requisitions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  req_no      TEXT NOT NULL UNIQUE,
  title       TEXT NOT NULL,
  dept_id     TEXT NOT NULL,
  dept_name   TEXT NOT NULL,
  headcount   INTEGER NOT NULL DEFAULT 1,
  filled      INTEGER NOT NULL DEFAULT 0,
  salary_min  REAL NOT NULL DEFAULT 0,
  salary_max  REAL NOT NULL DEFAULT 0,
  priority    TEXT NOT NULL DEFAULT '中',
  status      TEXT NOT NULL DEFAULT '招聘中',
  reason      TEXT,
  over_plan   INTEGER NOT NULL DEFAULT 0,
  override_reason TEXT,
  owner_id    INTEGER,
  created_at  INTEGER NOT NULL,
  closed_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_reqs_status ON recruitment_requisitions (status, dept_id);

CREATE TABLE IF NOT EXISTS candidates (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  req_id            INTEGER NOT NULL REFERENCES recruitment_requisitions(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  phone             TEXT NOT NULL,
  email             TEXT,
  source            TEXT,
  exp_years         REAL NOT NULL DEFAULT 0,
  current_company   TEXT,
  expected_salary   REAL NOT NULL DEFAULT 0,
  stage             TEXT NOT NULL DEFAULT '新简历',
  rating            TEXT,
  resume_url        TEXT,
  note              TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  UNIQUE (req_id, phone)
);
CREATE INDEX IF NOT EXISTS idx_candidates_req ON candidates (req_id, stage);

CREATE TABLE IF NOT EXISTS candidate_interviews (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id     INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  round            INTEGER NOT NULL DEFAULT 1,
  scheduled_at     TEXT NOT NULL,
  interviewer_ids  TEXT,
  mode             TEXT NOT NULL DEFAULT '现场',
  location         TEXT,
  result           TEXT NOT NULL DEFAULT '待面试',
  score            REAL,
  feedback         TEXT,
  created_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_interviews_candidate ON candidate_interviews (candidate_id, round);

CREATE TABLE IF NOT EXISTS offers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id  INTEGER NOT NULL UNIQUE REFERENCES candidates(id) ON DELETE CASCADE,
  req_id        INTEGER NOT NULL REFERENCES recruitment_requisitions(id) ON DELETE CASCADE,
  position      TEXT NOT NULL,
  level         TEXT,
  salary        REAL NOT NULL DEFAULT 0,
  planned_date  TEXT,
  expires_at    TEXT,
  status        TEXT NOT NULL DEFAULT '待审批',
  approver_id   INTEGER,
  approved_at   INTEGER,
  remark        TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_offers_status ON offers (status);

CREATE TABLE IF NOT EXISTS hire_onboardings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  offer_id      INTEGER NOT NULL UNIQUE REFERENCES offers(id) ON DELETE CASCADE,
  candidate_id  INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  employee_id   INTEGER,
  planned_date  TEXT,
  status        TEXT NOT NULL DEFAULT '待入职',
  checklist     TEXT,
  owner_id      INTEGER,
  onboarded_at  INTEGER,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_onboard_status ON hire_onboardings (status, planned_date);

CREATE TABLE IF NOT EXISTS probation_reviews (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id      INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  stage            INTEGER NOT NULL,
  due_date         TEXT NOT NULL,
  self_summary     TEXT,
  manager_summary  TEXT,
  score            REAL,
  recommendation   TEXT,
  status           TEXT NOT NULL DEFAULT '待自评',
  reviewer_id      INTEGER,
  submitted_at     INTEGER,
  decided_at       INTEGER,
  created_at       INTEGER NOT NULL,
  UNIQUE (employee_id, stage)
);
CREATE INDEX IF NOT EXISTS idx_probation_employee ON probation_reviews (employee_id, stage);

CREATE TABLE IF NOT EXISTS contract_templates (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL DEFAULT '固定期限',
  body        TEXT NOT NULL,
  fields      TEXT,
  status      TEXT NOT NULL DEFAULT '启用',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS contract_documents (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id   INTEGER NOT NULL UNIQUE,
  template_id   INTEGER,
  rendered_body TEXT NOT NULL,
  signed_file   TEXT,
  status        TEXT NOT NULL DEFAULT '已生成',
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS hr_tasks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  type          TEXT NOT NULL,
  ref_type      TEXT NOT NULL,
  ref_id        INTEGER,
  title         TEXT NOT NULL,
  detail        TEXT,
  due_date      TEXT,
  assignee_role TEXT NOT NULL DEFAULT 'HR',
  assignee_id   INTEGER,
  status        TEXT NOT NULL DEFAULT '待处理',
  dedupe_key    TEXT NOT NULL UNIQUE,
  created_at    INTEGER NOT NULL,
  done_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON hr_tasks (status, due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON hr_tasks (assignee_role, assignee_id, status);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reset_user ON password_reset_tokens (user_id, used_at);

CREATE TABLE IF NOT EXISTS perf_cycles (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date   TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT '进行中',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS perf_goals (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  cycle_id    INTEGER NOT NULL,
  employee_id INTEGER NOT NULL,
  dept_id     TEXT NOT NULL DEFAULT '0',
  title       TEXT NOT NULL,
  target      TEXT,
  weight      REAL NOT NULL DEFAULT 20,
  progress    INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT '进行中',
  created_by  INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_goals_emp ON perf_goals (employee_id, cycle_id);
CREATE INDEX IF NOT EXISTS idx_goals_dept ON perf_goals (dept_id, cycle_id);

CREATE TABLE IF NOT EXISTS perf_checkins (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  goal_id     INTEGER NOT NULL,
  employee_id INTEGER NOT NULL,
  progress    INTEGER NOT NULL,
  note        TEXT,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS perf_reviews (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  cycle_id    INTEGER NOT NULL,
  employee_id INTEGER NOT NULL,
  dept_id     TEXT NOT NULL DEFAULT '0',
  reviewer_id INTEGER,
  score       REAL,
  grade       TEXT,
  comment     TEXT,
  status      TEXT NOT NULL DEFAULT '已提交',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  UNIQUE (cycle_id, employee_id)
);
CREATE INDEX IF NOT EXISTS idx_reviews_dept ON perf_reviews (dept_id, cycle_id);

CREATE TABLE IF NOT EXISTS training_courses (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT '通用',
  dept_id     TEXT NOT NULL DEFAULT '0',
  description TEXT,
  content_url TEXT,
  content_kind TEXT,
  hours       REAL NOT NULL DEFAULT 2,
  status      TEXT NOT NULL DEFAULT '启用',
  created_by  INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_courses_dept ON training_courses (dept_id);

CREATE TABLE IF NOT EXISTS training_sessions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id  INTEGER NOT NULL,
  dept_id    TEXT NOT NULL DEFAULT '0',
  trainer    TEXT,
  start_at   TEXT NOT NULL,
  end_at     TEXT,
  location   TEXT,
  capacity   INTEGER NOT NULL DEFAULT 30,
  status     TEXT NOT NULL DEFAULT '待开始',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_course ON training_sessions (course_id, start_at);

CREATE TABLE IF NOT EXISTS training_enrollments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id   INTEGER NOT NULL,
  employee_id  INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT '已报名',
  score        REAL,
  completed_at INTEGER,
  created_at   INTEGER NOT NULL,
  UNIQUE (session_id, employee_id)
);
CREATE INDEX IF NOT EXISTS idx_enroll_emp ON training_enrollments (employee_id);

CREATE TABLE IF NOT EXISTS shift_schedules (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,
  dept_id     TEXT NOT NULL DEFAULT '0',
  work_date   TEXT NOT NULL,
  shift       TEXT NOT NULL DEFAULT '常白班',
  note        TEXT,
  created_by  INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  UNIQUE (employee_id, work_date)
);
CREATE INDEX IF NOT EXISTS idx_schedules_dept ON shift_schedules (dept_id, work_date);

CREATE TABLE IF NOT EXISTS custom_reports (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  source        TEXT NOT NULL,
  columns       TEXT NOT NULL,
  filters       TEXT,
  created_by    INTEGER,
  created_at    INTEGER,
  updated_at    INTEGER
);

CREATE INDEX IF NOT EXISTS idx_custom_reports_source ON custom_reports (source);

CREATE TABLE IF NOT EXISTS talent_pool (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  phone         TEXT NOT NULL UNIQUE,
  email         TEXT,
  position      TEXT,
  exp_years     REAL,
  current_company TEXT,
  expected_salary REAL,
  source        TEXT,
  skills        TEXT,
  note          TEXT,
  status        TEXT NOT NULL DEFAULT '可用',
  last_contact_at TEXT,
  created_by    INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pool_status ON talent_pool (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS benefit_plans (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  category    TEXT NOT NULL,
  scope       TEXT NOT NULL DEFAULT '全员',
  dept_id     TEXT,
  amount      REAL,
  cycle       TEXT NOT NULL DEFAULT '月度',
  description TEXT,
  status      TEXT NOT NULL DEFAULT '启用',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS benefit_enrollments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id       INTEGER NOT NULL,
  employee_id   INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT '已加入',
  effective_date TEXT,
  note          TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  UNIQUE (plan_id, employee_id)
);
CREATE INDEX IF NOT EXISTS idx_benefit_plan ON benefit_enrollments (plan_id, status);
`;

function tableSql(db, name) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(name);
  return row ? String(row.sql) : '';
}

function columnsOf(db) {
  return db
    .prepare("SELECT name FROM pragma_table_info('users')")
    .all()
    .map((row) => row.name);
}

/** 旧库的 users 表带 CHECK(email/phone 非空)，新账号没有邮箱，需要重建表去掉约束 */
function rebuildUsers(db) {
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    db.exec(`
      CREATE TABLE users_v2 (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        username        TEXT UNIQUE,
        email           TEXT UNIQUE,
        phone           TEXT UNIQUE,
        name            TEXT NOT NULL,
        role            TEXT NOT NULL DEFAULT 'EMPLOYEE',
        password_hash   TEXT NOT NULL,
        second_password_hash TEXT,
        status          TEXT NOT NULL DEFAULT 'active',
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until    INTEGER,
        last_login_at   INTEGER,
        created_at      INTEGER NOT NULL,
        updated_at      INTEGER NOT NULL
      );
    `);
    db.exec(`
      INSERT INTO users_v2
        (id, username, email, phone, name, role, password_hash, second_password_hash,
         status, failed_attempts, locked_until, last_login_at, created_at, updated_at)
      SELECT id, NULL, email, phone, name, role, password_hash, second_password_hash,
             status, failed_attempts, locked_until, last_login_at, created_at, updated_at
      FROM users;
    `);
    db.exec('DROP TABLE users');
    db.exec('ALTER TABLE users_v2 RENAME TO users');
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

function sanitizeUsername(value, fallback) {
  const cleaned = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^[._-]+/, '');
  if (cleaned.length >= 2) return cleaned.slice(0, 20);
  return fallback;
}

/** 给老账号补登录名：优先邮箱前缀，其次 user{id}，并保证唯一 */
function backfillUsernames(db) {
  const rows = db.prepare('SELECT id, username, email FROM users ORDER BY id').all();
  const taken = new Set(rows.filter((r) => r.username).map((r) => String(r.username).toLowerCase()));
  const update = db.prepare('UPDATE users SET username = ? WHERE id = ?');

  for (const row of rows) {
    if (row.username) continue;
    const local = row.email ? String(row.email).split('@')[0] : '';
    let base = sanitizeUsername(local, `user${row.id}`);
    let candidate = base;
    let n = 1;
    while (taken.has(candidate)) {
      candidate = `${base}${n++}`.slice(0, 20);
    }
    taken.add(candidate);
    update.run(candidate, row.id);
  }
}

const ORG_SEED = [
  ['1', '总经办', '0'],
  ['2', '人力资源部', '0'],
  ['3', '研发部', '0'],
  ['4', '市场部', '0'],
  ['5', '财务部', '0'],
  ['31', '研发部·前端组', '3'],
  ['32', '研发部·后端组', '3'],
  ['33', '研发部·测试组', '3'],
  ['9999', '未分配', '0'],
];

function seedOrg(db) {
  const done = db.prepare("SELECT value FROM app_meta WHERE key = 'org_seed_v2'").get();
  if (done) return;
  const now = Date.now();
  const insert = db.prepare(
    'INSERT OR IGNORE INTO departments (id, name, parent_id, sort, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  ORG_SEED.forEach(([id, name, parentId], index) => {
    insert.run(Number(id), name, parentId, index, 'active', now, now);
  });
  // 旧库曾把一级部门挂在总经办下，这里修正为公司直属
  db.prepare("UPDATE departments SET parent_id = '0' WHERE id IN (2, 3, 4, 5)").run();
  db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('org_seed_v2', ?)").run(String(now));
}

function openDb(file) {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  // 旧结构可能是"邮箱/手机号二选一"的账号表，先迁移再建索引
  const existing = columnsOf(db);
  if (existing.length && !existing.includes('username')) {
    rebuildUsers(db);
  } else if (existing.length && /CHECK\s*\(\s*email IS NOT NULL/i.test(tableSql(db, 'users'))) {
    rebuildUsers(db);
  }

  db.exec(SCHEMA);

  const columns = columnsOf(db);
  if (!columns.includes('second_password_hash')) {
    db.exec('ALTER TABLE users ADD COLUMN second_password_hash TEXT');
  }
  if (!columns.includes('username')) {
    db.exec('ALTER TABLE users ADD COLUMN username TEXT');
  }

  backfillUsernames(db);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username COLLATE NOCASE)');

  // 员工档案的扩展列（旧库补列）
  const empCols = db
    .prepare("SELECT name FROM pragma_table_info('employees')")
    .all()
    .map((row) => row.name);
  const employeeExtraColumns = [
    'address', 'emergency_name', 'emergency_rel', 'emergency_phone',
    'gender', 'birthday', 'education', 'id_card',
    'contract_no', 'contract_type', 'contract_start', 'contract_end',
    'leave_date', 'note',
  ];
  for (const col of employeeExtraColumns) {
    if (!empCols.includes(col)) db.exec(`ALTER TABLE employees ADD COLUMN ${col} TEXT`);
  }

  // 打卡地点的扩展列（旧库补列）
  const attCols = db.prepare("SELECT name FROM pragma_table_info('attendance_records')").all().map((row) => row.name);
  for (const col of ['in_lat', 'in_lng', 'out_lat', 'out_lng']) {
    if (!attCols.includes(col)) db.exec(`ALTER TABLE attendance_records ADD COLUMN ${col} REAL`);
  }
  for (const col of ['in_place', 'out_place']) {
    if (!attCols.includes(col)) db.exec(`ALTER TABLE attendance_records ADD COLUMN ${col} TEXT`);
  }

  // 部门的编制人数（旧库补列）
  const deptCols = db.prepare("SELECT name FROM pragma_table_info('departments')").all().map((row) => row.name);
  if (!deptCols.includes('plan_headcount')) {
    db.exec('ALTER TABLE departments ADD COLUMN plan_headcount INTEGER NOT NULL DEFAULT 0');
  }

  // 招聘需求超编特批（旧库补列）
  const reqCols = db.prepare("SELECT name FROM pragma_table_info('recruitment_requisitions')").all().map((row) => row.name);
  for (const col of ['over_plan', 'override_reason']) {
    if (!reqCols.includes(col)) {
      const ddl = col === 'over_plan'
        ? `ALTER TABLE recruitment_requisitions ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`
        : `ALTER TABLE recruitment_requisitions ADD COLUMN ${col} TEXT`;
      db.exec(ddl);
    }
  }

  // 培训课程内容链接（旧库补列）
  const courseCols = db.prepare("SELECT name FROM pragma_table_info('training_courses')").all().map((row) => row.name);
  for (const col of ['content_url', 'content_kind']) {
    if (!courseCols.includes(col)) db.exec(`ALTER TABLE training_courses ADD COLUMN ${col} TEXT`);
  }

  seedOrg(db);

  return db;
}

function isUniqueViolation(err) {
  return Boolean(err && typeof err.message === 'string' && /UNIQUE constraint failed/i.test(err.message));
}

module.exports = { openDb, isUniqueViolation };
