/* =========================================================
   data.js — 演示数据与业务口径
   固定演示日期 2026-11-12（周四）
   ========================================================= */
(function () {
  'use strict';

  const TODAY = '2026-11-12';
  const TODAY_LABEL = '2026年11月12日 周四';

  /* ---------- date utils ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const parse = (s) => new Date(s + 'T00:00:00');
  const fmtDate = (s) => {
    const d = parse(s);
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  };
  const weekdayCn = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const addDays = (s, n) => {
    const d = parse(s);
    d.setDate(d.getDate() + n);
    return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate());
  };
  const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 86400000) + 1;
  const isWeekend = (s) => [0, 6].includes(parse(s).getDay());
  const monthWorkdays = (y, m) => {
    const last = new Date(y, m, 0).getDate();
    const out = [];
    for (let d = 1; d <= last; d++) {
      const s = ymd(y, m, d);
      if (!isWeekend(s)) out.push(s);
    }
    return out;
  };
  const NOV_WORKDAYS = monthWorkdays(2026, 11);
  const OCT_WORKDAYS = monthWorkdays(2026, 10);

  /* ---------- money ---------- */
  const money = (n) => (Math.round(n) || 0).toLocaleString('zh-CN');
  const money2 = (n) => (Math.round(n * 100) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  /* ---------- departments ---------- */
  const depts = [
    { id: 1, name: '总经办', parentId: 0, managerId: 1, code: 'GM', est: '2016-03', desc: '战略、经营分析与总经理办公室' },
    { id: 2, name: '人力资源部', parentId: 0, managerId: 4, code: 'HR', est: '2016-03', desc: '招聘、薪酬、培训与员工关系' },
    { id: 3, name: '研发部', parentId: 0, managerId: 9, code: 'RD', est: '2016-06', desc: '产品研发、平台架构与质量保障' },
    { id: 31, name: '前端组', parentId: 3, managerId: 11, code: 'RD-FE', est: '2018-09', desc: 'Web 与移动端界面开发' },
    { id: 32, name: '后端组', parentId: 3, managerId: 15, code: 'RD-BE', est: '2016-06', desc: '服务端、数据与基础设施' },
    { id: 33, name: '测试组', parentId: 3, managerId: 18, code: 'RD-QA', est: '2019-04', desc: '自动化测试与质量体系' },
    { id: 4, name: '市场部', parentId: 0, managerId: 21, code: 'MKT', est: '2016-08', desc: '品牌、增长与渠道合作' },
    { id: 5, name: '财务部', parentId: 0, managerId: 28, code: 'FIN', est: '2016-03', desc: '核算、资金与经营分析' }
  ];

  /* ---------- employees ----------
     [id, 工号, 姓名, 性别, deptId, 岗位, 职级, 状态, 入职日, 生日, 手机尾号, 学历, 院校, 专业, 基本, 岗位, 绩效]
  */
  const raw = [
    [1, 'ZH0001', '顾承宇', '男', 1, '总经理', 'M5', '在职', '2016-03-01', '1978-05-12', '0208', '硕士', '浙江大学', '工商管理', 42000, 9000, 8000],
    [2, 'ZH0002', '苏晚晴', '女', 1, '总经理助理', 'P5', '在职', '2019-07-15', '1993-09-08', '1736', '本科', '南京大学', '行政管理', 15000, 3500, 2500],
    [3, 'ZH0003', '周砚', '男', 1, '经营分析专员', 'P6', '在职', '2023-04-10', '1996-02-20', '4419', '硕士', '上海财经大学', '统计学', 18000, 4000, 3000],
    [4, 'ZH0004', '郑望', '女', 2, '人力资源总监', 'M4', '在职', '2017-09-01', '1985-03-17', '6620', '本科', '武汉大学', '人力资源管理', 34000, 7000, 6000],
    [5, 'ZH0005', '林澈', '女', 2, '人事专员', 'P5', '在职', '2020-06-08', '1995-11-03', '0912', '本科', '华东师范大学', '人力资源管理', 14000, 3000, 2200],
    [6, 'ZH0006', '白晓', '女', 2, '招聘专员', 'P4', '在职', '2022-03-14', '1997-06-25', '3388', '本科', '苏州大学', '心理学', 11000, 2200, 1800],
    [7, 'ZH0007', '何雨桐', '女', 2, '薪酬绩效专员', 'P5', '在职', '2021-05-20', '1994-12-01', '7251', '本科', '上海大学', '劳动与社会保障', 13000, 2800, 2000],
    [8, 'ZH0008', '许知微', '女', 2, '培训专员', 'P4', '在职', '2023-08-21', '1998-04-09', '5106', '本科', '浙江师范大学', '教育学', 10500, 2000, 1500],
    [9, 'ZH0009', '沈知远', '男', 3, '研发经理', 'M3', '在职', '2018-04-02', '1988-07-14', '8804', '硕士', '同济大学', '软件工程', 32000, 7000, 6000],
    [10, 'ZH0010', '谢云舟', '男', 3, '系统架构师', 'P8', '在职', '2017-11-06', '1986-12-19', '2290', '硕士', '中国科学技术大学', '计算机科学', 33000, 7000, 5000],
    [11, 'ZH0011', '韩青', '女', 31, '前端组长', 'P7', '在职', '2019-03-18', '1990-06-21', '7743', '本科', '北京邮电大学', '软件工程', 24000, 5000, 4000],
    [12, 'ZH0012', '陈屿', '男', 31, '前端工程师', 'P5', '在职', '2021-07-05', '1996-10-22', '4135', '本科', '杭州电子科技大学', '计算机科学', 16000, 3200, 2600],
    [13, 'ZH0013', '唐宁', '女', 31, '前端工程师', 'P5', '在职', '2022-09-13', '1997-03-05', '9608', '本科', '浙江工业大学', '数字媒体', 15500, 3000, 2400],
    [14, 'ZH0014', '苏叶', '女', 31, '前端工程师', 'P4', '试用', '2026-08-17', '1999-05-30', '1182', '本科', '宁波大学', '计算机科学', 13000, 2000, 1200],
    [15, 'ZH0015', '罗一鸣', '男', 32, '后端组长', 'P7', '在职', '2019-11-11', '1992-01-30', '5547', '硕士', '哈尔滨工业大学', '计算机科学', 25000, 5200, 4200],
    [16, 'ZH0016', '姜述', '男', 32, '后端工程师', 'P6', '在职', '2021-02-22', '1994-08-16', '6031', '本科', '西安电子科技大学', '软件工程', 19000, 3800, 3000],
    [17, 'ZH0017', '陆行舟', '男', 32, '后端工程师', 'P5', '在职', '2022-06-27', '1995-11-08', '8725', '本科', '南京理工大学', '计算机科学', 16500, 3200, 2500],
    [18, 'ZH0018', '方既明', '男', 33, '测试组长', 'P7', '在职', '2020-01-06', '1993-09-12', '3016', '本科', '东南大学', '软件工程', 22000, 4500, 3500],
    [19, 'ZH0019', '顾小满', '女', 33, '测试工程师', 'P4', '试用', '2026-09-01', '1999-02-27', '7480', '本科', '南京邮电大学', '软件工程', 12000, 1800, 1000],
    [20, 'ZH0020', '温言', '女', 33, '测试工程师', 'P4', '试用', '2026-08-03', '2000-01-14', '2957', '本科', '合肥工业大学', '信息管理', 11800, 1800, 1000],
    [21, 'ZH0021', '邵广川', '男', 4, '市场总监', 'M3', '在职', '2016-09-05', '1984-10-02', '4416', '本科', '中山大学', '市场营销', 31000, 7000, 7000],
    [22, 'ZH0022', '秦朗', '男', 4, '品牌经理', 'P6', '在职', '2019-05-13', '1991-04-18', '3321', '本科', '厦门大学', '广告学', 19000, 4000, 3500],
    [23, 'ZH0023', '江浔', '女', 4, '市场专员', 'P4', '在职', '2023-02-20', '1998-08-07', '8050', '本科', '暨南大学', '市场营销', 10500, 2000, 1500],
    [24, 'ZH0024', '孟今', '女', 4, '活动策划', 'P5', '在职', '2022-04-11', '1996-12-12', '6674', '本科', '中国传媒大学', '传播学', 13000, 2600, 2000],
    [25, 'ZH0025', '邓一舟', '男', 4, '渠道经理', 'P6', '在职', '2020-08-24', '1989-03-23', '1187', '本科', '华南理工大学', '工商管理', 19500, 4000, 3200],
    [26, 'ZH0026', '施然', '女', 4, '内容运营', 'P4', '在职', '2024-03-04', '1999-07-19', '9263', '本科', '浙江传媒学院', '网络与新媒体', 11000, 2000, 1600],
    [27, 'ZH0027', '高远', '男', 4, '市场专员', 'P4', '待离职', '2023-07-10', '1997-09-28', '2019', '本科', '深圳大学', '市场营销', 10800, 2000, 1400],
    [28, 'ZH0028', '裴清', '女', 5, '财务总监', 'M3', '在职', '2016-05-16', '1983-08-11', '5589', '本科', '东北财经大学', '会计学', 30000, 6500, 5500],
    [29, 'ZH0029', '曲婉', '女', 5, '会计', 'P5', '在职', '2018-10-08', '1990-05-06', '7137', '本科', '江西财经大学', '会计学', 15000, 3000, 2200],
    [30, 'ZH0030', '段铭', '男', 5, '出纳', 'P4', '在职', '2021-03-29', '1993-02-15', '3842', '本科', '浙江财经大学', '财务管理', 11500, 2200, 1600],
    [31, 'ZH0031', '卢予', '女', 5, '财务分析师', 'P5', '试用', '2026-09-15', '1996-11-25', '6204', '硕士', '上海国家会计学院', '金融学', 15000, 2600, 1800],
    [32, 'ZH0032', '夏禾', '女', 5, '会计助理', 'P3', '离职', '2024-07-01', '2000-06-03', '4755', '本科', '嘉兴大学', '会计学', 8500, 1500, 1000],
    [33, 'ZH0033', '卫莱', '女', 4, '品牌设计', 'P5', '在职', '2021-06-15', '1995-04-26', '8871', '本科', '中国美术学院', '视觉传达', 14500, 2800, 2200]
  ];

  const empColors = [
    ['#e4f1ec', '#0c6e5c'], ['#f6ecdc', '#96631f'], ['#e8eef5', '#33597c'],
    ['#f7e9e4', '#96452f'], ['#ecebe3', '#5c6357'], ['#efe8f2', '#6a4a72']
  ];

  const deptOf = (id) => depts.find((d) => d.id === id) || depts[0];

  const employees = raw.map((r, i) => {
    const [id, empNo, name, gender, deptId, position, level, status, hireDate, birthday, phoneTail, edu, school, major, base, post, perf] = r;
    const d = deptOf(deptId);
    const pinyin = { 顾承宇: 'Gu.Chengyu', 苏晚晴: 'Su.Wanqing', 周砚: 'Zhou.Yan', 郑望: 'Zheng.Wang', 林澈: 'Lin.Che', 白晓: 'Bai.Xiao', 何雨桐: 'He.Yutong', 许知微: 'Xu.Zhiwei', 沈知远: 'Shen.Zhiyuan', 谢云舟: 'Xie.Yunzhou', 韩青: 'Han.Qing', 陈屿: 'Chen.Yu', 唐宁: 'Tang.Ning', 苏叶: 'Su.Ye', 罗一鸣: 'Luo.Yiming', 姜述: 'Jiang.Shu', 陆行舟: 'Lu.Xingzhou', 方既明: 'Fang.Jiming', 顾小满: 'Gu.Xiaoman', 温言: 'Wen.Yan', 邵广川: 'Shao.Guangchuan', 秦朗: 'Qin.Lang', 江浔: 'Jiang.Xun', 孟今: 'Meng.Jin', 邓一舟: 'Deng.Yizhou', 施然: 'Shi.Ran', 高远: 'Gao.Yuan', 裴清: 'Pei.Qing', 曲婉: 'Qu.Wan', 段铭: 'Duan.Ming', 卢予: 'Lu.Yu', 夏禾: 'Xia.He', 卫莱: 'Wei.Lai' }[name];
    const c = empColors[i % empColors.length];
    return {
      id, empNo, name, gender, deptId, dept: d.name, position, level, status,
      hireDate, birthday, phone: '138' + String(10000000 + id * 137911).slice(-8),
      phoneMask: '138****' + phoneTail,
      email: pinyin.toLowerCase() + '@zhihui-tech.com',
      account: pinyin,
      edu, school, major,
      idCard: '3301' + (gender === '男' ? '02' : '06') + birthday.replace(/-/g, '').slice(2) + String(1000 + id * 37).slice(-4),
      address: ['杭州市余杭区文一西路 969 号', '杭州市西湖区文三路 90 号', '杭州市滨江区网商路 599 号'][i % 3],
      emergency: { name: ['顾立', '苏建平', '周正', '郑宏', '林建', '白宇', '何军', '许文', '沈国栋', '谢明', '韩立', '陈建国', '唐伟', '苏强', '罗志', '姜海', '陆平', '方成', '顾德', '温书', '邵远', '秦川', '江平', '孟凡', '邓辉', '施健', '高翔', '裴元', '曲直', '段勇', '卢广', '夏斌', '卫东'][i], rel: ['父亲', '母亲', '配偶'][i % 3], phone: '139' + String(20000000 + id * 7919).slice(-8) },
      contract: {
        no: 'HT2024' + String(id).padStart(4, '0'),
        type: i % 5 === 0 ? '无固定期限' : '固定期限',
        start: ['2024-01-01', '2024-06-01', '2025-01-01'][i % 3],
        end: i % 5 === 0 ? '—' : ['2027-12-31', '2026-12-31', '2028-05-31'][i % 3]
      },
      salary: { base, post, perf, allowance: 600 + (id % 5) * 100 },
      managerId: deptId === 3 ? 9 : deptId === 31 ? 11 : deptId === 32 ? 15 : deptId === 33 ? 18 : d.managerId,
      avatar: c[1], avatarBg: c[0],
      initial: name.slice(0, 1)
    };
  });

  const byId = (id) => employees.find((e) => e.id === id);
  const byNo = (no) => employees.find((e) => e.empNo === no);

  /* headcount */
  function headcount(deptId) {
    const ids = [deptId, ...depts.filter((d) => d.parentId === deptId).map((d) => d.id)];
    return employees.filter((e) => ids.includes(e.deptId) && e.status !== '离职').length;
  }

  /* ---------- roles & demo users ---------- */
  const roles = {
    GM: { key: 'GM', label: '总经理', scope: '全部数据（只读）', desc: '经营驾驶舱、组织人才、经济报告与例外审批' },
    ADMIN: { key: 'ADMIN', label: '系统管理员', scope: '全部数据', desc: '系统配置、账号与权限、全部业务数据' },
    HR: { key: 'HR', label: '人事经理', scope: '全公司人事数据', desc: '招聘、入职、员工档案与账号创建' },
    FINANCE: { key: 'FINANCE', label: '财务经理', scope: '全公司考勤与薪资', desc: '考勤、薪资核算与发放，兼本部门团队管理' },
    MANAGER: { key: 'MANAGER', label: '部门经理', scope: '本部门及以下', desc: '本部门排班、假期、目标绩效与培训' },
    EMPLOYEE: { key: 'EMPLOYEE', label: '普通员工', scope: '仅本人', desc: '本人考勤、请假、薪资、培训与目标' }
  };

  const users = {
    GM: { empId: 1, account: 'gm', roleLabel: '总经理', roleTag: 'GM' },
    ADMIN: { empId: 1, account: 'admin', roleLabel: '系统管理员', roleTag: 'ADMIN' },
    HR: { empId: 5, account: 'Lin.Che', roleLabel: '人事经理', roleTag: 'HR' },
    FINANCE: { empId: 2, account: 'Su.Wanqing', roleLabel: '财务经理', roleTag: 'FINANCE' },
    MANAGER: { empId: 9, account: 'Shen.Zhiyuan', roleLabel: '研发经理', roleTag: 'MANAGER' },
    EMPLOYEE: { empId: 12, account: 'Chen.Yu', roleLabel: '前端工程师', roleTag: 'EMPLOYEE' }
  };

  /* ---------- navigation ---------- */
  const NAV = {
    GM: [
      { group: '经营', items: [{ key: 'dashboard', label: '经营驾驶舱', icon: 'grid' }] },
      { group: '组织与人才', items: [{ key: 'org', label: '组织与人才', icon: 'tree' }, { key: 'recruitment', label: '招聘进展', icon: 'briefcase' }, { key: 'onboarding', label: '试用期概览', icon: 'user' }, { key: 'training', label: '培训管理', icon: 'graduation' }] },
      { group: '决策', items: [{ key: 'gm-approvals', label: '审批决策', icon: 'check' }] },
      { group: '洞察', items: [{ key: 'reports', label: '经济报告', icon: 'chart' }] },
      { group: '公告', items: [{ key: 'notices', label: '公告管理', icon: 'pin' }] }
    ],
    ADMIN: [
      { group: '概览', items: [{ key: 'dashboard', label: '工作台', icon: 'grid' }, { key: 'tasks', label: '我的待办', icon: 'check' }] },
      { group: '组织与人事', items: [{ key: 'employees', label: '员工管理', icon: 'users' }, { key: 'org', label: '组织架构', icon: 'tree' }] },
      { group: '选人与育人', items: [{ key: 'recruitment', label: '招聘管理', icon: 'briefcase' }, { key: 'onboarding', label: '入职与试用', icon: 'user' }, { key: 'accounts', label: '账号与身份', icon: 'lock' }] },
      { group: '时间与审批', items: [{ key: 'attendance', label: '考勤管理', icon: 'clock' }, { key: 'leave', label: '请假审批', icon: 'calendar' }] },
      { group: '薪酬与洞察', items: [{ key: 'salary', label: '薪资管理', icon: 'yuan' }, { key: 'benefits', label: '福利管理', icon: 'gift' }, { key: 'reports', label: '统计报表', icon: 'chart' }] },
      { group: '系统', items: [{ key: 'notices', label: '公告管理', icon: 'pin' }, { key: 'settings', label: '系统设置', icon: 'sliders' }] }
    ],
    HR: [
      { group: '概览', items: [{ key: 'dashboard', label: '工作台', icon: 'grid' }, { key: 'tasks', label: '我的待办', icon: 'check' }] },
      { group: '组织与人事', items: [{ key: 'employees', label: '员工管理', icon: 'users' }, { key: 'org', label: '组织架构', icon: 'tree' }] },
      { group: '选人与育人', items: [{ key: 'recruitment', label: '招聘管理', icon: 'briefcase' }, { key: 'onboarding', label: '入职与试用', icon: 'user' }, { key: 'accounts', label: '账号与身份', icon: 'lock' }] },
      { group: '培训', items: [{ key: 'training', label: '培训管理', icon: 'graduation' }] },
      { group: '薪酬与福利', items: [{ key: 'benefits', label: '福利管理', icon: 'gift' }] },
      { group: '数据与报表', items: [{ key: 'reports', label: '统计报表', icon: 'chart' }, { key: 'custom-reports', label: '自定义报表', icon: 'grid' }] },
      { group: '公司', items: [{ key: 'notices', label: '公司公告', icon: 'pin' }] }
    ],
    FINANCE: [
      { group: '概览', items: [{ key: 'dashboard', label: '财务工作台', icon: 'grid' }, { key: 'tasks', label: '我的待办', icon: 'check' }] },
      { group: '我的团队', items: [{ key: 'employees', label: '团队员工', icon: 'users' }, { key: 'schedule', label: '排班管理', icon: 'calendar' }, { key: 'performance', label: '目标绩效', icon: 'chart' }, { key: 'training', label: '培训管理', icon: 'graduation' }] },
      { group: '财务工作', items: [{ key: 'attendance', label: '考勤管理', icon: 'clock' }, { key: 'salary', label: '薪资管理', icon: 'yuan' }, { key: 'reports', label: '统计报表', icon: 'chart' }] },
      { group: '公司', items: [{ key: 'notices', label: '公司公告', icon: 'pin' }] }
    ],
    MANAGER: [
      { group: '概览', items: [{ key: 'dashboard', label: '工作台', icon: 'grid' }, { key: 'tasks', label: '我的待办', icon: 'check' }] },
      { group: '我的团队', items: [{ key: 'employees', label: '团队员工', icon: 'users' }, { key: 'schedule', label: '排班管理', icon: 'calendar' }, { key: 'performance', label: '目标绩效', icon: 'chart' }, { key: 'training', label: '培训管理', icon: 'graduation' }] },
      { group: '招聘与试用', items: [{ key: 'recruitment', label: '招聘进展', icon: 'briefcase' }, { key: 'onboarding', label: '试用期评估', icon: 'user' }] },
      { group: '审批', items: [{ key: 'leave', label: '待我审批', icon: 'check' }] },
      { group: '公司', items: [{ key: 'reports', label: '团队报表', icon: 'chart' }, { key: 'notices', label: '公司公告', icon: 'pin' }] }
    ],
    EMPLOYEE: [
      { group: '概览', items: [{ key: 'dashboard', label: '我的工作台', icon: 'grid' }] },
      { group: '我的', items: [{ key: 'my-attendance', label: '我的考勤', icon: 'clock' }, { key: 'my-leave', label: '我的请假', icon: 'calendar' }, { key: 'my-salary', label: '我的薪资', icon: 'yuan' }, { key: 'benefits', label: '我的福利', icon: 'gift' }, { key: 'my-training', label: '我的培训', icon: 'graduation' }, { key: 'my-performance', label: '我的目标', icon: 'chart' }] },
      { group: '成长', items: [{ key: 'onboarding', label: '试用与合同', icon: 'file' }] },
      { group: '组织', items: [{ key: 'org', label: '组织架构', icon: 'tree' }, { key: 'notices', label: '公司公告', icon: 'pin' }] }
    ]
  };

  const PAGE_META = {
    dashboard: { parent: '概览', title: '工作台' },
    'gm-approvals': { parent: '决策', title: '审批决策' },
    notices: { parent: '公司', title: '公司公告' },
    employees: { parent: '组织与人事', title: '员工管理' },
    org: { parent: '组织与人事', title: '组织架构' },
    attendance: { parent: '时间与审批', title: '考勤管理' },
    leave: { parent: '时间与审批', title: '请假审批' },
    salary: { parent: '薪酬与洞察', title: '薪资管理' },
    reports: { parent: '薪酬与洞察', title: '统计报表' },
    settings: { parent: '系统', title: '系统设置' },
    'my-attendance': { parent: '我的', title: '我的考勤' },
    'my-leave': { parent: '我的', title: '我的请假' },
    'my-salary': { parent: '我的', title: '我的薪资' },
    'custom-reports': { parent: '数据与报表', title: '自定义报表' },
    tasks: { parent: '概览', title: '我的待办' },
    benefits: { parent: '薪酬与福利', title: '福利管理' },
    recruitment: { parent: '选人与育人', title: '招聘管理' },
    onboarding: { parent: '选人与育人', title: '入职与试用' },
    accounts: { parent: '组织与人事', title: '账号与身份' },
    schedule: { parent: '我的团队', title: '排班管理' },
    performance: { parent: '我的团队', title: '目标绩效' },
    training: { parent: '我的团队', title: '培训管理' },
    'my-training': { parent: '我的', title: '我的培训' },
    'my-performance': { parent: '我的', title: '我的目标' }
  };

  /* ---------- leave ---------- */
  const leaveTypes = [
    { key: 'annual', label: '年假', color: '#0c6e5c', paid: true },
    { key: 'personal', label: '事假', color: '#a9701f', paid: false },
    { key: 'sick', label: '病假', color: '#a54434', paid: true },
    { key: 'comp', label: '调休', color: '#3a5e8c', paid: true },
    { key: 'marriage', label: '婚假', color: '#6a4a72', paid: true }
  ];
  const leaveType = (k) => leaveTypes.find((t) => t.key === k) || leaveTypes[0];

  const leaves = [
    {
      id: 'LV202611160003', empId: 12, type: 'personal', start: '2026-11-16', end: '2026-11-17', days: 2, half: false,
      reason: '家中老人住院需要陪护，已与前端组长同步排期', status: '待HR', appliedAt: '2026-11-12 09:14',
      records: [
        { role: '部门经理', name: '沈知远', action: '通过', time: '2026-11-12 10:02', comment: '排期已交接，同意。' },
        { role: '人事专员', name: '林澈', action: '待处理', time: '', comment: '' }
      ]
    },
    {
      id: 'LV202611170004', empId: 6, type: 'annual', start: '2026-11-18', end: '2026-11-20', days: 3, half: false,
      reason: '年假出行，招聘面试已安排同事代为跟进', status: '待HR', appliedAt: '2026-11-11 16:40',
      records: [
        { role: '部门经理', name: '郑望', action: '通过', time: '2026-11-11 17:22', comment: '同意，注意交接候选人跟进表。' },
        { role: '人事专员', name: '林澈', action: '待处理', time: '', comment: '' }
      ]
    },
    {
      id: 'LV202611130002', empId: 15, type: 'sick', start: '2026-11-13', end: '2026-11-13', days: 1, half: false,
      reason: '急性肠胃炎，附社区医院就诊记录', status: '待HR', appliedAt: '2026-11-12 08:05',
      records: [
        { role: '部门经理', name: '沈知远', action: '通过', time: '2026-11-12 08:31', comment: '安心休息，代码评审延后。' },
        { role: '人事专员', name: '林澈', action: '待处理', time: '', comment: '' }
      ]
    },
    {
      id: 'LV202611050001', empId: 5, type: 'annual', start: '2026-11-05', end: '2026-11-06', days: 2, half: false,
      reason: '年假两天，处理家中事务，工作已交接', status: '已通过', appliedAt: '2026-10-28 14:20',
      records: [
        { role: '部门经理', name: '郑望', action: '通过', time: '2026-10-28 15:02', comment: '同意。' },
        { role: '人事专员', name: '何雨桐', action: '通过', time: '2026-10-28 16:11', comment: '已核对年假余额。' }
      ]
    },
    {
      id: 'LV202610280006', empId: 13, type: 'comp', start: '2026-10-28', end: '2026-10-28', days: 1, half: false,
      reason: '10 月 18 日版本发布加班调休', status: '已通过', appliedAt: '2026-10-26 10:05',
      records: [
        { role: '部门经理', name: '沈知远', action: '通过', time: '2026-10-26 11:40', comment: '已核对加班单。' }
      ]
    },
    {
      id: 'LV202610200005', empId: 23, type: 'personal', start: '2026-10-20', end: '2026-10-20', days: 0.5, half: true,
      reason: '下午办理居住证', status: '已驳回', appliedAt: '2026-10-19 09:30',
      records: [
        { role: '部门经理', name: '邵广川', action: '驳回', time: '2026-10-19 10:12', comment: '当天有客户路演，建议改期。' }
      ]
    },
    {
      id: 'LV202610150004', empId: 16, type: 'sick', start: '2026-10-15', end: '2026-10-16', days: 2, half: false,
      reason: '感冒发热，遵医嘱休息两天', status: '已通过', appliedAt: '2026-10-14 20:10',
      records: [
        { role: '部门经理', name: '沈知远', action: '通过', time: '2026-10-14 21:03', comment: '同意。' },
        { role: '人事专员', name: '林澈', action: '通过', time: '2026-10-15 09:02', comment: '已备案。' }
      ]
    },
    {
      id: 'LV202611190005', empId: 14, type: 'personal', start: '2026-11-19', end: '2026-11-19', days: 1, half: false,
      reason: '家中临时有事，需请一天事假，任务已与唐宁交接', status: '待部门经理', appliedAt: '2026-11-12 10:26',
      records: [
        { role: '部门经理', name: '沈知远', action: '待处理', time: '', comment: '' },
        { role: '人事专员', name: '林澈', action: '待处理', time: '', comment: '' }
      ]
    },
    {
      id: 'LV202611200006', empId: 13, type: 'annual', start: '2026-11-20', end: '2026-11-20', days: 1, half: false,
      reason: '年假一天，陪家人体检，前端值班已安排', status: '待部门经理', appliedAt: '2026-11-12 11:08',
      records: [
        { role: '部门经理', name: '沈知远', action: '待处理', time: '', comment: '' },
        { role: '人事专员', name: '林澈', action: '待处理', time: '', comment: '' }
      ]
    }
  ];

  const balances = {
    5: { annual: { total: 5, used: 2 }, personal: { total: 0, used: 0 }, sick: { total: 5, used: 0 }, comp: { total: 2, used: 0 }, marriage: { total: 10, used: 0 } },
    12: { annual: { total: 5, used: 2 }, personal: { total: 0, used: 0 }, sick: { total: 5, used: 1 }, comp: { total: 1.5, used: 0.5 }, marriage: { total: 10, used: 0 } },
    6: { annual: { total: 5, used: 2 }, personal: { total: 0, used: 0 }, sick: { total: 5, used: 0 }, comp: { total: 1, used: 0 }, marriage: { total: 10, used: 0 } },
    15: { annual: { total: 7, used: 3 }, personal: { total: 0, used: 0 }, sick: { total: 10, used: 2 }, comp: { total: 2, used: 1 }, marriage: { total: 10, used: 0 } },
    9: { annual: { total: 10, used: 4 }, personal: { total: 0, used: 0 }, sick: { total: 10, used: 0 }, comp: { total: 3, used: 1 }, marriage: { total: 10, used: 0 } }
  };
  const balanceOf = (id) => balances[id] || { annual: { total: 5, used: 1 }, personal: { total: 0, used: 0 }, sick: { total: 5, used: 0 }, comp: { total: 2, used: 0 }, marriage: { total: 10, used: 0 } };

  /* ---------- attendance ---------- */
  const hash = (s) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return Math.abs(h);
  };
  const overrides = {
    5: {
      '2026-11-03': { status: '迟到', in: '09:09', out: '18:32', lateMin: 9 },
      '2026-11-05': { status: '请假', in: '—', out: '—', note: '年假 0.5 天（下午）' },
      '2026-11-06': { status: '请假', in: '—', out: '—', note: '年假 1 天' },
      '2026-11-10': { status: '迟到', in: '09:14', out: '18:46', lateMin: 14 },
      '2026-11-12': { status: '缺卡', in: '08:52', out: '—', note: '下班未打卡' }
    },
    12: {
      '2026-11-02': { status: '迟到', in: '09:12', out: '19:05', lateMin: 12 },
      '2026-11-09': { status: '迟到', in: '09:22', out: '20:10', lateMin: 22 },
      '2026-11-11': { status: '早退', in: '08:55', out: '17:10', note: '早退 50 分钟' }
    }
  };
  const leaveOnDate = (empId, date) => leaves.find((l) => l.empId === empId && l.status === '已通过' && date >= l.start && date <= l.end);

  function attendanceOf(empId, date) {
    if (isWeekend(date)) return { status: '休息', in: '—', out: '—', rest: true };
    if (date > TODAY) return { status: '未到', in: '—', out: '—', future: true };
    const ov = overrides[empId] && overrides[empId][date];
    const lv = leaveOnDate(empId, date);
    if (lv && (!ov || ov.status === '请假')) {
      const t = leaveType(lv.type);
      return { status: '请假', in: '—', out: '—', note: `${t.label} ${lv.days} 天`, leaveType: lv.type };
    }
    if (ov) return ov;
    const h = hash(empId + date);
    const r = h % 100;
    if (r < 5) {
      const late = 3 + (h % 26);
      return { status: '迟到', in: `09:${pad(late)}`, out: `18:${pad(10 + (h % 50))}`, lateMin: late };
    }
    if (r < 7) return { status: '早退', in: `08:${pad(40 + (h % 18))}`, out: `17:${pad(h % 55)}`, note: '早退' };
    if (r < 9) return { status: '缺卡', in: `08:${pad(45 + (h % 14))}`, out: '—', note: '下班未打卡' };
    return { status: '正常', in: `08:${pad(35 + (h % 24))}`, out: `18:${pad(5 + (h % 54))}` };
  }

  function monthAttendance(empId, y, m) {
    return monthWorkdays(y, m).map((d) => ({ date: d, ...attendanceOf(empId, d) }));
  }

  function attendanceSummary(empId, y, m) {
    const all = monthAttendance(empId, y, m);
    const rows = y === 2026 && m === 11 ? all.filter((r) => r.date <= TODAY) : all;
    const sum = { workdays: rows.length, normal: 0, late: 0, early: 0, missing: 0, leave: 0, lateMin: 0 };
    rows.forEach((r) => {
      if (r.status === '正常') sum.normal++;
      else if (r.status === '迟到') { sum.late++; sum.lateMin += r.lateMin || 0; }
      else if (r.status === '早退') sum.early++;
      else if (r.status === '缺卡') sum.missing++;
      else if (r.status === '请假') sum.leave += 1;
    });
    return sum;
  }

  /* ---------- salary ---------- */
  const TAX = [
    [3000, 0.03, 0], [12000, 0.1, 210], [25000, 0.2, 1410], [35000, 0.25, 2660],
    [55000, 0.3, 4410], [80000, 0.35, 7160], [Infinity, 0.45, 15160]
  ];
  function incomeTax(taxable) {
    if (taxable <= 0) return 0;
    for (const [cap, rate, deduct] of TAX) {
      if (taxable <= cap) return Math.round(taxable * rate - deduct);
    }
    return 0;
  }

  function salaryOf(empId, month) {
    const e = byId(empId);
    const s = e.salary;
    const gross = s.base + s.post + s.perf + s.allowance;
    const social = Math.round(gross * 0.105);
    const fund = Math.round(gross * 0.07);
    const tax = incomeTax(gross - social - fund - 5000);
    const net = gross - social - fund - tax;
    const monthIdx = Number(month.slice(5, 7));
    const status = month === '2026-11' ? (empId % 7 === 0 ? '待核算' : '核算中') : '已发放';
    return { empId, month, base: s.base, post: s.post, perf: s.perf, allowance: s.allowance, gross, social, fund, tax, net, status, monthIdx };
  }

  const salaryMonths = ['2026-11', '2026-10', '2026-09', '2026-08'];

  /* ---------- notifications & announcements ---------- */
  const notifications = [
    { type: 'warn', icon: 'calendar', title: '3 条请假单等待你终审', desc: '陈屿、白晓、罗一鸣 · 最早 11-13 生效', time: '8 分钟前', page: 'leave' },
    { type: 'info', icon: 'alert', title: '11 月考勤异常待处理 6 条', desc: '缺卡 4 条 · 迟到 2 条 · 需在 15 日前确认', time: '1 小时前', page: 'attendance' },
    { type: 'ok', icon: 'yuan', title: '10 月薪资已全部发放', desc: '32 人 · 实发合计 ¥ 743,268.00', time: '昨天 17:30', page: 'salary' },
    { type: 'info', icon: 'users', title: '苏叶试用期将在 5 天后到期', desc: '前端组 · 入职 2026-08-17 · 待发起转正评估', time: '昨天 09:12', page: 'employees' }
  ];

  const announcements = [
    { tag: '制度', title: '《2026 年考勤与休假管理办法》修订生效', date: '11-10', desc: '迟到缓冲调整为 5 分钟，年假最小请假单位 0.5 天。' },
    { tag: '活动', title: 'Q4 全员大会 · 11 月 28 日 14:00', date: '11-08', desc: '地点：A 座 3F 多功能厅，同步线上直播。' },
    { tag: '人事', title: '11 月社保公积金基数申报截止 11-20', date: '11-05', desc: '请各部门在本月 18 日前完成异动材料提交。' }
  ];

  /* ---------- org chart layout ---------- */
  const orgRoot = {
    id: 1, name: '顾承宇', title: '总经理', dept: '总经办', children: [
      { id: 4, name: '郑望', title: '人力资源总监', dept: '人力资源部', children: [
        { id: 5, name: '林澈', title: '人事专员', dept: '人力资源部' },
        { id: 6, name: '白晓', title: '招聘专员', dept: '人力资源部' },
        { id: 7, name: '何雨桐', title: '薪酬绩效专员', dept: '人力资源部' },
        { id: 8, name: '许知微', title: '培训专员', dept: '人力资源部' }
      ] },
      { id: 9, name: '沈知远', title: '研发经理', dept: '研发部', children: [
        { id: 10, name: '谢云舟', title: '系统架构师', dept: '研发部' },
        { id: 11, name: '韩青', title: '前端组长', dept: '前端组', children: [
          { id: 12, name: '陈屿', title: '前端工程师', dept: '前端组' },
          { id: 13, name: '唐宁', title: '前端工程师', dept: '前端组' },
          { id: 14, name: '苏叶', title: '前端工程师', dept: '前端组' }
        ] },
        { id: 15, name: '罗一鸣', title: '后端组长', dept: '后端组', children: [
          { id: 16, name: '姜述', title: '后端工程师', dept: '后端组' },
          { id: 17, name: '陆行舟', title: '后端工程师', dept: '后端组' }
        ] },
        { id: 18, name: '方既明', title: '测试组长', dept: '测试组', children: [
          { id: 19, name: '顾小满', title: '测试工程师', dept: '测试组' },
          { id: 20, name: '温言', title: '测试工程师', dept: '测试组' }
        ] }
      ] },
      { id: 21, name: '邵广川', title: '市场总监', dept: '市场部', children: [
        { id: 22, name: '秦朗', title: '品牌经理', dept: '市场部' },
        { id: 25, name: '邓一舟', title: '渠道经理', dept: '市场部' },
        { id: 33, name: '卫莱', title: '品牌设计', dept: '市场部' },
        { id: 24, name: '孟今', title: '活动策划', dept: '市场部' },
        { id: 23, name: '江浔', title: '市场专员', dept: '市场部' },
        { id: 26, name: '施然', title: '内容运营', dept: '市场部' },
        { id: 27, name: '高远', title: '市场专员', dept: '市场部' }
      ] },
      { id: 28, name: '裴清', title: '财务总监', dept: '财务部', children: [
        { id: 29, name: '曲婉', title: '会计', dept: '财务部' },
        { id: 30, name: '段铭', title: '出纳', dept: '财务部' },
        { id: 31, name: '卢予', title: '财务分析师', dept: '财务部' }
      ] }
    ]
  };

  /* ---------- candidates（招聘看板，用于工作台） ---------- */
  const funnel = [
    { stage: '简历筛选', count: 86 },
    { stage: '初试', count: 34 },
    { stage: '复试', count: 15 },
    { stage: 'offer', count: 6 },
    { stage: '入职', count: 4 }
  ];

  window.DB = {
    today: TODAY, todayLabel: TODAY_LABEL, company: '智汇科技',
    depts, employees, roles, users, NAV, PAGE_META, headcount,
    leaveTypes, leaveType, leaves, balanceOf, balances,
    attendanceOf, monthAttendance, attendanceSummary,
    salaryOf, salaryMonths, money, money2,
    notifications, announcements, orgRoot, funnel,
    NOV_WORKDAYS, OCT_WORKDAYS, byId, byNo, deptOf,
    addDays, daysBetween, isWeekend, monthWorkdays, weekdayCn, fmtDate, parse,
    navFor(role) { return NAV[role] || NAV.HR; },
    activeEmployees() { return employees.filter((e) => e.status !== '离职'); },
    deptEmployees(deptId, deep) {
      const ids = deep ? [deptId, ...depts.filter((d) => d.parentId === deptId).map((d) => d.id)] : [deptId];
      return employees.filter((e) => ids.includes(e.deptId) && e.status !== '离职');
    }
  };
})();
