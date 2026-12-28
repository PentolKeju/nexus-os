-- Additive bootstrap. No user credentials or demo jobs in this file.
CREATE TABLE IF NOT EXISTS sessions (
 token TEXT PRIMARY KEY, expires INTEGER NOT NULL, owner TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY, until_ts INTEGER NOT NULL, count INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS otp (owner TEXT PRIMARY KEY, counter INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS agents (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, department TEXT NOT NULL, instructions TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, detail TEXT NOT NULL,
 created TEXT DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL,url TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,title TEXT NOT NULL,body TEXT NOT NULL,updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS devices (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT UNIQUE NOT NULL,
 os TEXT DEFAULT '', cpu REAL, ram REAL, disk REAL, battery REAL,
 charging INTEGER, gpu TEXT DEFAULT '', vram REAL, free REAL,
 seen INTEGER DEFAULT 0, ready INTEGER DEFAULT 0, engine TEXT DEFAULT 'ollama',
 models TEXT DEFAULT '[]', score INTEGER DEFAULT 0, reason TEXT DEFAULT 'Waiting for pairing'
);
CREATE TABLE IF NOT EXISTS tasks (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL, agents TEXT NOT NULL,
 mode TEXT NOT NULL, status TEXT NOT NULL, target TEXT DEFAULT 'auto', model TEXT DEFAULT 'auto',
 assigned TEXT, device_name TEXT DEFAULT '', used_model TEXT DEFAULT '', engine TEXT DEFAULT '',
 lease TEXT, deadline INTEGER, step INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0,
 result TEXT DEFAULT '', error TEXT DEFAULT '', updated TEXT NOT NULL, created TEXT NOT NULL,
 project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
 occurrence TEXT UNIQUE, memory TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS task_queue ON tasks(status, created);
CREATE INDEX IF NOT EXISTS recent_tasks ON tasks(created);
CREATE INDEX IF NOT EXISTS task_device ON tasks(assigned,status);
CREATE UNIQUE INDEX IF NOT EXISTS busy ON tasks(assigned) WHERE status='running';
CREATE TABLE IF NOT EXISTS schedules (
 id TEXT PRIMARY KEY,title TEXT NOT NULL,prompt TEXT NOT NULL,agents TEXT NOT NULL,mode TEXT NOT NULL,
 target TEXT NOT NULL,model TEXT NOT NULL,memory TEXT DEFAULT '', summary TEXT DEFAULT '',
 interval_hours INTEGER NOT NULL,next_run INTEGER NOT NULL,enabled INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS due ON schedules(enabled,next_run);
CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,code TEXT UNIQUE NOT NULL,name TEXT NOT NULL,kind TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS journal(id TEXT PRIMARY KEY,day TEXT NOT NULL,memo TEXT NOT NULL,created TEXT NOT NULL,
 reverses TEXT UNIQUE REFERENCES journal(id));
CREATE INDEX IF NOT EXISTS book_date ON journal(day,created);
CREATE TABLE IF NOT EXISTS lines(entry_id TEXT NOT NULL REFERENCES journal(id),account_id TEXT NOT NULL REFERENCES accounts(id),
 debit INTEGER NOT NULL,credit INTEGER NOT NULL,PRIMARY KEY(entry_id,account_id),
 CHECK ((debit>0 AND credit=0) OR (credit>0 AND debit=0)));
CREATE TABLE IF NOT EXISTS setup(key TEXT PRIMARY KEY);
INSERT OR IGNORE INTO agents SELECT 'engineering','Engineering','Engineering','Propose maintainable code, list assumptions and suggest tests. Never claim you ran them.' WHERE NOT EXISTS (SELECT 1 FROM setup WHERE key='seed');
INSERT OR IGNORE INTO agents SELECT 'accounting','Accounting','Finance','Use supplied records. Flag missing inputs and arithmetic discrepancies.' WHERE NOT EXISTS (SELECT 1 FROM setup WHERE key='seed');
INSERT OR IGNORE INTO agents SELECT 'research','Research','Research','Separate evidence from estimates. Never fabricate sources or claim to have browsed.' WHERE NOT EXISTS (SELECT 1 FROM setup WHERE key='seed');
INSERT OR IGNORE INTO agents SELECT 'creative','Creative Director','Creative','Draft a clear creative brief and a practical shot list.' WHERE NOT EXISTS (SELECT 1 FROM setup WHERE key='seed');
INSERT OR IGNORE INTO agents SELECT 'personal','Personal Assistant','Operations','Plan the work and draft concise communications. Do not claim actions were taken.' WHERE NOT EXISTS (SELECT 1 FROM setup WHERE key='seed');
INSERT OR IGNORE INTO agents SELECT 'quality','Quality Review','Quality','Check the previous draft against the request, identify errors, and produce a corrected version.' WHERE NOT EXISTS (SELECT 1 FROM setup WHERE key='seed');
INSERT OR IGNORE INTO accounts VALUES
 ('cash','1000','Cash / Bank','asset'),('ar','1100','Accounts receivable','asset'),
 ('payable','2000','Accounts payable','liability'),('equity','3000','Owner equity','equity'),
 ('income','4000','Revenue','income'),('expense','5000','Operating expenses','expense');
INSERT OR IGNORE INTO setup VALUES('seed');
