import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createCipheriv, createDecipheriv, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { transition } from '../lib/filing-actions.mjs';
import config from '../lib/config.json' with { type: 'json' };
const key = Buffer.from(process.env.REPORT_KEY || '', 'hex');
if (key.length !== 32) throw Error('请设置持久的 32 字节十六进制密钥 REPORT_KEY');
const db = new DatabaseSync(process.env.REPORT_DB || 'reports.sqlite');
db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS users(name TEXT PRIMARY KEY,org TEXT,role TEXT,hash TEXT,changed INTEGER,disabled INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY,org TEXT,status TEXT,body BLOB);
 CREATE TABLE IF NOT EXISTS events(time TEXT,actor TEXT,action TEXT,target TEXT);
 CREATE INDEX IF NOT EXISTS by_org ON reports(org,status);
 CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,tag TEXT,days INTEGER);
 INSERT OR IGNORE INTO settings VALUES(1,'2026.12 · IV',90);`);
const sql = (s) => db.prepare(s),
  sessions = new Map(),
  attempts = new Map(),
  derive = promisify(scrypt);
const rules = () => sql('SELECT tag,days FROM settings').get();
const audit = (name, action, target = '') =>
  sql('INSERT INTO events VALUES(?,?,?,?)').run(new Date().toISOString(), name, action, target);
const token = () => randomBytes(32).toString('hex');
function seal(row) {
  const iv = randomBytes(12),
    c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(row.id + '|' + row.org));
  return Buffer.concat([iv, c.update(JSON.stringify(row)), c.final(), c.getAuthTag()]);
}
function unseal({ id, org, body }) {
  const c = createDecipheriv('aes-256-gcm', key, body.slice(0, 12));
  c.setAAD(Buffer.from(id + '|' + org));
  c.setAuthTag(body.slice(-16));
  return JSON.parse(Buffer.concat([c.update(body.slice(12, -16)), c.final()]).toString());
}
async function password(v) {
  if (
    typeof v !== 'string' ||
    v.length < 12 ||
    v.length > 128 ||
    !/[a-z]/.test(v) ||
    !/[A-Z]/.test(v) ||
    !/[0-9]/.test(v) ||
    !/[\W_]/.test(v)
  )
    throw Error('密码须含大小写字母、数字和特殊字符，长度 12–128');
  const salt = token();
  return salt + '.' + (await derive(v, salt, 64)).toString('hex');
}
async function matches(v, u) {
  const [salt, hash] = u?.hash.split('.') || [token(), '0'.repeat(128)];
  return (
    timingSafeEqual(await derive(String(v).slice(0, 128), salt, 64), Buffer.from(hash, 'hex')) && u && !u.disabled
  );
}
const account = (name) => sql('SELECT * FROM users WHERE name=?').get(name);
async function create(name, org, role, pass) {
  if (![name, org].every((x) => typeof x === 'string' && /^[\p{L}\p{N}_.@-]{1,80}$/u.test(x)))
    throw Error('请输入有效账号及企业编号');
  const hash = await password(pass);
  if (account(name)) throw Error('账号已存在');
  sql('INSERT INTO users(name,org,role,hash,changed) VALUES(?,?,?,?,?)').run(name, org, role, hash, Date.now());
}
if (!sql('SELECT 1 FROM users').get())
  await create(process.env.REPORT_ADMIN || 'admin', '管理', 'admin', process.env.REPORT_PASSWORD);
setInterval(() => {
  for (const m of [sessions, attempts]) for (const [k, v] of m) if (v.until < Date.now()) m.delete(k);
}, 60000).unref();
function view(u, row) {
  if (u.role !== 'reviewer') return row;
  return row.status === '已提交'
    ? { ...row, versions: [row.versions.at(-1)], logs: [] }
    : { id: row.id, deleted: true };
}
async function handle(req, res, q) {
  const sid = (req.headers.cookie || '').match(/(?:^|; *)filing=([\da-f]+)/)?.[1],
    session = sessions.get(sid);
  const u = session && session.until > Date.now() ? account(session.name) : null;
  const { action, name, org, role, id } = q;
  if (action === 'login') {
    const k = req.socket.remoteAddress + '|' + name,
      a = attempts.get(k) || { until: Date.now() + 300000, n: 0 };
    attempts.set(k, a);
    if (++a.n > 8 || !(await matches(q.password, account(name))))
      throw Error('账户或密码有误，连续失败请稍后重试');
    attempts.delete(k);
    sessions.delete(sid);
    const key = token();
    sessions.set(key, { name, until: Date.now() + 8 * 3600000 });
    res.setHeader(
      'Set-Cookie',
      'filing=' +
        key +
        '; Path=/filings; HttpOnly; SameSite=Strict' +
        (process.env.REPORT_HTTP_LOCAL === '1' ? '' : '; Secure'),
    );
    audit(name, action);
    return {};
  }
  if (action === 'session')
    return !u || u.disabled
      ? {}
      : {
          name: u.name,
          role: u.role,
          org: u.org,
          due: Date.now() - u.changed > rules().days * 86400000,
          ...rules(),
        };
  if (!u || u.disabled) throw Error('请重新登录');
  const admin = u.role === 'admin';
  if (action === 'logout') {
    sessions.delete(sid);
    audit(u.name, action);
    return {};
  }
  if (action === 'password') {
    if (!(await matches(q.current, u))) throw Error('原密码错误');
    sql('UPDATE users SET hash=?,changed=? WHERE name=?').run(await password(q.password), Date.now(), u.name);
    for (const [k, v] of sessions) if (k !== sid && v.name === u.name) sessions.delete(k);
    audit(u.name, action);
    return {};
  }
  if (admin && action === 'settings') {
    if (
      typeof q.tag !== 'string' ||
      !q.tag.trim() ||
      q.tag.length > 50 ||
      !Number.isInteger(+q.days) ||
      +q.days < 1 ||
      +q.days > 365
    )
      throw Error('请检查版本标记和提醒天数');
    sql('UPDATE settings SET tag=?,days=?').run(q.tag, +q.days);
    audit(u.name, action);
    return {};
  }
  if (admin && action === 'create' && ['operator', 'reviewer'].includes(role)) {
    await create(name, org, role, q.password);
    audit(u.name, action, name);
    return {};
  }
  if (admin && action === 'users') return sql('SELECT name,org,role,disabled FROM users').all();
  if (admin && action === 'toggle') {
    sql("UPDATE users SET disabled=1-disabled WHERE role!='admin' AND name=?").run(name);
    for (const [k, v] of sessions) if (v.name === name) sessions.delete(k);
    audit(u.name, action, name);
    return {};
  }
  if (action === 'list') {
    const rows = admin
      ? sql("SELECT * FROM reports WHERE status!='删除'").all()
      : sql("SELECT * FROM reports WHERE org=? AND status!='删除'").all(u.org);
    return rows.filter((r) => u.role !== 'reviewer' || r.status === '已提交').map((r) => view(u, unseal(r)));
  }
  if (typeof id !== 'string') throw Error('无效请求');
  const prev = sql('SELECT * FROM reports WHERE id=?').get(id);
  if ((prev && !admin && prev.org !== u.org) || (u.role === 'reviewer' && prev?.status !== '已提交'))
    throw Error('无权访问此报告');
  const old = prev ? unseal(prev) : null;
  if (u.role === 'reviewer' && action === '导出') q.version = old.versions.length - 1;
  const next = transition(old, q, u, config);
  if (['生成', '提交'].includes(action)) next.versions.at(-1).template = rules().tag;
  db.exec('BEGIN IMMEDIATE');
  try {
    sql(
      'INSERT INTO reports VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,body=excluded.body',
    ).run(id, next.org, next.deleted ? '删除' : next.status, seal(next));
    audit(u.name, action, id);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return view(u, next);
}
const prefix = '/cbam-platform/';
createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  if (req.method === 'POST' && req.url === '/filings' && req.headers['x-filing'] === '1') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 2000000) throw Error('请求过大');
        chunks.push(chunk);
      }
      const data = await handle(req, res, JSON.parse(Buffer.concat(chunks).toString()));
      res.end(JSON.stringify(data));
    } catch (e) {
      res.statusCode = 400;
      res.end(
        JSON.stringify({
          error: /^[\u4e00-\u9fa5]/.test(e.message) ? e.message : '无法处理请求，请检查数据或服务配置',
        }),
      );
    }
    return;
  }
  const path = req.url.split('?')[0];
  if (path === '/') {
    res.writeHead(302, { Location: prefix });
    res.end();
    return;
  }
  if (path.startsWith(prefix)) {
    const file = path.slice(prefix.length) || 'index.html';
    if (/^(?:index\.html|compat\.js|favicon\.svg|assets\/[\w.-]+\.(?:css|js|woff2))$/.test(file))
      try {
        const bytes = readFileSync(new URL('../docs/' + file, import.meta.url));
        res.setHeader(
          'Content-Type',
          {
            html: 'text/html; charset=utf-8',
            css: 'text/css',
            js: 'application/javascript',
            svg: 'image/svg+xml',
            woff2: 'font/woff2',
          }[file.split('.').at(-1)],
        );
        res.end(
          file === 'index.html'
            ? bytes.toString().replace('<head>', '<head><meta name="cbam-team" content="1">')
            : bytes,
        );
        return;
      } catch {}
  }
  res.writeHead(404);
  res.end();
}).listen(Number(process.env.PORT || 5189), '127.0.0.1', () => console.log('Team server ready'));
