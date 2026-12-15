import { transition } from '../lib/filing-actions.mjs';
import { template, project } from '../lib/filing.mjs';

// No password, plaintext company data or unwrapped role key is stored on disk.
const enc = new TextEncoder(),
  str = new TextDecoder(),
  random = (n) => crypto.getRandomValues(new Uint8Array(n));
const hex = (arr) => Array.from(arr, (x) => x.toString(16).padStart(2, '0')).join('');
const ident = async (name) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(name))));
const raw = () => Array.from(random(32));
async function derive(password, salt) {
  const k = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', iterations: 600000, hash: 'SHA-256', salt },
    k,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}
const aes = (k) => crypto.subtle.importKey('raw', new Uint8Array(k), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function pack(key, tag, data) {
  const iv = random(12);
  return {
    iv,
    bytes: await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: enc.encode(tag) },
      key,
      enc.encode(JSON.stringify(data)),
    ),
  };
}
async function unpack(key, tag, obj) {
  return JSON.parse(
    str.decode(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: obj.iv, additionalData: enc.encode(tag) },
        key,
        obj.bytes,
      ),
    ),
  );
}
const req = (q) =>
  new Promise((resolve, reject) => {
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
let opening;
function connect() {
  if (!opening) {
    const q = indexedDB.open('cbam-accounts-v1', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('vault');
    opening = req(q);
  }
  return opening;
}
async function read() {
  const db = await connect();
  return req(db.transaction('vault').objectStore('vault').get('state'));
}
async function commit(next) {
  const db = await connect(),
    tx = db.transaction('vault', 'readwrite'),
    store = tx.objectStore('vault');
  const prev = await req(store.get('state'));
  if ((prev?.rev || 0) !== next.rev) throw Error('资料已由另一窗口更新，请重新登录再操作');
  store.put({ ...next, rev: next.rev + 1 }, 'state');
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}
let active = null,
  tail = Promise.resolve(),
  pending = 0;
function serial(fn) {
  pending++;
  const job = tail.then(fn).finally(() => {
    pending--;
  });
  tail = job.catch(() => {});
  return job;
}
export const session = () =>
  active
    ? {
        name: active.user.name,
        role: active.user.role,
        org: active.company.name,
        ...active.settings,
        due: Date.now() - active.user.changed >= active.settings.days * 86400000,
      }
    : null;
export const initialized = async () => !!(await read());
export const pendingWrites = () => pending > 0;
const policy = (v) => {
  if (
    typeof v !== 'string' ||
    v.length < 12 ||
    v.length > 128 ||
    !/[a-z]/.test(v) ||
    !/[A-Z]/.test(v) ||
    !/[0-9]/.test(v) ||
    !/[\W_]/.test(v)
  )
    throw Error('密码须包含大小写字母、数字和特殊字符，长度 12–128 位');
};
function label(s) {
  const v = String(s || '').trim();
  if (!/^[\p{L}\p{N}_.@()（） -]{1,80}$/u.test(v)) throw Error('请填写有效的账号或企业名称，最多 80 个字符');
  return v;
}
function company(name) {
  return { name, id: hex(random(16)), key: raw(), review: raw() };
}
async function wrap(user, password) {
  policy(password);
  const id = await ident(user.name),
    salt = random(16),
    key = await derive(password, salt);
  return { salt, lock: await pack(key, id, user), generation: hex(random(16)), disabled: false };
}
async function authenticate(db, name, password) {
  const id = await ident(name),
    entry = db?.users[id];
  try {
    const key = await derive(password, entry?.salt || random(16));
    if (!entry || entry.disabled) throw Error();
    const user = await unpack(key, id, entry.lock);
    if (user.name !== name) throw Error();
    return { id, key, user, generation: entry.generation };
  } catch {
    throw Error('账号或密码有误，或账号已停用');
  }
}
function check(db, s) {
  const u = db?.users[s?.id];
  if (!s || s !== active || !u || u.disabled || s.generation !== u.generation)
    throw Error('登录已失效，请退出后重新登录');
}
const event = (s, action, target = '') => ({
  at: new Date().toISOString(),
  actor: s.user.name,
  org: s.company.name,
  action,
  target,
});
async function log(db, s, action, target = '') {
  const k = s.company.id + (s.user.role === 'reviewer' ? '-review' : '');
  const key = await aes(s.company.key);
  const rows = db.logs[k] ? await unpack(key, 'log:' + k, db.logs[k]) : [];
  rows.push(event(s, action, target));
  db.logs[k] = await pack(key, 'log:' + k, rows);
}
async function context(db, auth, org) {
  const company =
    auth.user.role === 'admin'
      ? auth.user.companies.find((c) => c.name === org) || auth.user.companies[0]
      : auth.user.company;
  const s = { ...auth, company, settings: db.settings, cache: {}, versions: {} };
  if (s.user.role !== 'reviewer') {
    for (const key of ['cbam-workspace-v1', 'cbam-local-records-v1']) {
      const tag = company.id + '/' + key,
        obj = db.data[tag];
      if (obj) s.cache[key] = await unpack(await aes(company.key), tag, obj);
      s.versions[key] = obj?.rev || 0;
    }
  }
  return s;
}
export async function login(name, password, org = '') {
  return serial(async () => {
    if (active) throw Error('请先退出当前账号');
    const db = await read(),
      auth = await authenticate(db, name.trim(), password);
    const s = await context(db, auth, org);
    await log(db, s, '登录');
    await commit(db);
    active = s;
    return session();
  });
}
export async function setup(name, password, org) {
  name = label(name);
  org = label(org);
  const user = { name, role: 'admin', changed: Date.now(), companies: [company(org)], members: [] };
  const id = await ident(name);
  if (await read()) throw Error('此浏览器已有管理员');
  await commit({
    rev: 0,
    users: { [id]: await wrap(user, password) },
    settings: { tag: template, days: 90, fullTitle: '运营商完整排放报告', shortTitle: '运营商简明排放报告' },
    data: {},
    logs: {},
  });
  return login(name, password);
}
export async function logout() {
  const s = active;
  await serial(async () => {
    try {
      if (!s) return;
      const db = await read();
      if (db?.users[s.id]?.generation === s.generation) {
        await log(db, s, '退出');
        await commit(db);
      }
    } catch {
      /* Always lock the UI if the storage device is full. */
    } finally {
      active = null;
    }
  });
}
export async function selectCompany(org) {
  return serial(async () => {
    const s = active,
      db = await read();
    check(db, s);
    if (s.user.role !== 'admin' || !s.user.companies.some((c) => c.name === org)) throw Error('企业范围无效');
    const next = await context(db, s, org);
    await log(db, next, '进入企业');
    await commit(db);
    active = next;
  });
}
export async function directory() {
  const s = active,
    db = await read();
  check(db, s);
  if (s.user.role !== 'admin') throw Error('仅管理员可查看账号');
  const users = await Promise.all(
    s.user.members.map(async (m) => ({ ...m, disabled: db.users[await ident(m.name)].disabled })),
  );
  return { users, orgs: s.user.companies.map((c) => c.name) };
}
export async function auditLog() {
  const s = active,
    db = await read();
  check(db, s);
  if (s.user.role !== 'admin') throw Error('仅管理员可查看日志');
  const rows = [];
  for (const c of s.user.companies)
    for (const review of [false, true]) {
      const k = c.id + (review ? '-review' : '');
      if (db.logs[k]) rows.push(...(await unpack(await aes(review ? c.review : c.key), 'log:' + k, db.logs[k])));
    }
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}
export function manage(action, q) {
  return serial(async () => {
    const s = active,
      db = await read();
    check(db, s);
    const u = JSON.parse(JSON.stringify(s.user));
    const own = db.users[s.id];
    if (action === 'password') {
      await authenticate(db, u.name, q.current);
      policy(q.password);
      if (q.password === q.current) throw Error('新密码须与原密码不同');
      u.changed = Date.now();
      db.users[s.id] = await wrap(u, q.password);
    } else {
      if (u.role !== 'admin') throw Error('仅管理员可执行此操作');
      if (action === '设置') {
        if (!Number.isInteger(+q.days) || +q.days < 1 || +q.days > 365) throw Error('提醒周期应为 1–365 天');
        db.settings = { days: +q.days };
        for (const k of ['tag', 'fullTitle', 'shortTitle']) {
          if (!q[k]?.trim() || q[k].length > 60) throw Error('请填写模板版本及报告标题，每项最多 60 字');
          db.settings[k] = q[k].trim();
        }
      } else if (action === '新增企业') {
        const org = label(q.org);
        if (u.companies.some((c) => c.name === org)) throw Error('企业已存在');
        u.companies.push(company(org));
      } else {
        const name = label(q.name),
          id = await ident(name);
        const m = u.members.find((r) => r.name === name);
        if (action === '停用' || action === '启用') {
          if (!m) throw Error('账号不存在');
          db.users[id].disabled = action === '停用';
          db.users[id].generation = hex(random(16));
        } else if (action === '新增账号' || action === '重设密码') {
          if (action === '新增账号' && db.users[id]) throw Error('账号已存在');
          if (action === '重设密码' && !m) throw Error('账号不存在');
          const role = m?.role || q.role,
            org = m?.org || q.org,
            c = u.companies.find((x) => x.name === org);
          if (!c || !['operator', 'reviewer'].includes(role)) throw Error('企业或角色无效');
          const grant = role === 'operator' ? c : { id: c.id, name: c.name, key: c.review };
          const entry = await wrap({ role, name, company: grant, changed: Date.now() }, q.password);
          entry.disabled = !!db.users[id]?.disabled;
          db.users[id] = entry;
          if (!m) u.members.push({ name, org, role });
        } else throw Error('不支持此操作');
      }
      own.lock = await pack(s.key, s.id, u);
      own.generation = hex(random(16));
    }
    await log(db, s, action === 'password' ? '修改密码' : action, q.name || q.org || '');
    await commit(db);
    if (action === 'password') {
      const auth = await authenticate(db, u.name, q.password);
      s.generation = auth.generation;
      s.key = auth.key;
    }
    s.generation = db.users[s.id].generation;
    s.user = u;
    s.settings = db.settings;
    if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
      const channel = new BroadcastChannel('cbam-account-status');
      channel.postMessage('credentials');
      channel.close();
    }
  });
}
export function recordEvent(action, target = '') {
  const s = active;
  if (!s) return Promise.resolve();
  return serial(async () => {
    const db = await read();
    check(db, s);
    await log(db, s, action, target);
    await commit(db);
  });
}
let latest = Promise.resolve();
export const saved = () => latest;
export function scopedStorage() {
  const s = active;
  if (!s) return localStorage;
  if (s.user.role === 'reviewer') throw Error('核查账号仅能查看已提交的报告');
  return {
    getItem: (k) => s.cache[k] ?? null,
    setItem(k, value) {
      if (s !== active) throw Error('登录已失效');
      s.cache[k] = value;
      latest = serial(async () => {
        const db = await read();
        check(db, s);
        const tag = s.company.id + '/' + k,
          rev = s.versions[k] || 0;
        if ((db.data[tag]?.rev || 0) !== rev) throw Error('资料已由其他窗口修改，请退出后重新登录');
        db.data[tag] = { ...(await pack(await aes(s.company.key), tag, value)), rev: rev + 1 };
        await log(db, s, k === 'cbam-workspace-v1' ? '保存企业、产品或模型资料' : '保存核算记录');
        await commit(db);
        s.versions[k] = rev + 1;
      });
      latest.catch((e) => {
        if (typeof window !== 'undefined')
          window.dispatchEvent(new CustomEvent('cbam-storage-error', { detail: e.message }));
      });
    },
  };
}
export function deviceReport(action, body, config) {
  const s = active;
  return serial(async () => {
    const db = await read();
    check(db, s);
    const who = session(),
      review = who.role === 'reviewer',
      org = s.company;
    const prefix = org.id + (review ? '/review/' : '/report/'),
      key = await aes(org.key);
    if (action === 'list') {
      return Promise.all(
        Object.keys(db.data)
          .filter((k) => k.startsWith(prefix))
          .map((k) => unpack(key, k, db.data[k])),
      );
    }
    if (review) throw Error('核查账号为只读');
    const tag = prefix + body.id,
      view = org.id + '/review/' + body.id;
    const old = db.data[tag] ? await unpack(key, tag, db.data[tag]) : null;
    const next = transition(old, { ...body, action }, who, config);
    if (['生成', '提交'].includes(action)) {
      const v = next.versions[next.versions.length - 1];
      v.template = db.settings.tag;
      v.title = v.data.type === '完整报告' ? db.settings.fullTitle : db.settings.shortTitle;
    }
    if (next.deleted) delete db.data[tag];
    else db.data[tag] = await pack(key, tag, next);
    if (next.status === '已提交') {
      const { id, status, data, updated, rev } = next;
      db.data[view] = await pack(await aes(org.review), view, {
        id,
        status,
        data: project(data, false),
        updated,
        rev,
        org: org.name,
        logs: [],
        versions: [],
      });
    } else delete db.data[view];
    const name = next.data?.facility || old?.data?.facility || '未填设施';
    const title = (next.data?.type || old?.data?.type || '报告') + ' · ' + name + ' · ' + body.id;
    await log(db, s, action, title);
    if (action === '生成') await log(db, s, '导出 Word', title);
    await commit(db);
    return next;
  });
}

export async function stillAuthorized() {
  if (!active) return true;
  const s = active;
  try {
    check(await read(), s);
    return true;
  } catch {
    return false;
  }
}
