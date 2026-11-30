import { DatabaseSync } from 'node:sqlite';
const d = new DatabaseSync('E:/web_program/app/data/auth.db', { readOnly: true });
console.log('users', d.prepare('SELECT id, username, name, role, status FROM users ORDER BY id').all());
console.log('roles', d.prepare('SELECT * FROM roles').all());
console.log('depts', d.prepare('SELECT id, name, manager_id, parent_id FROM departments ORDER BY id').all());
console.log('emps', d.prepare('SELECT id, user_id, name, dept_id, dept_name, position, level, status, manager_id FROM employees ORDER BY id').limit ? d.prepare('SELECT id, user_id, name, dept_id, dept_name, position, level, status, manager_id FROM employees ORDER BY id LIMIT 20').all() : []);
d.close();