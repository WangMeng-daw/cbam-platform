// Run with an isolated IndexedDB implementation, never the user's browser profile.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  setup,
  login,
  logout,
  selectCompany,
  session,
  deviceReport,
  scopedStorage,
  saved,
  manage,
  directory,
  auditLog,
  initialized,
} from '../browser/device-accounts.mjs';
import { example, rankShares, summaryOf, inspect, importFiling } from '../lib/filing.mjs';
import config from '../lib/config.json' with { type: 'json' };
import { word } from '../browser/filing-word.mjs';
import { unzipSync, strFromU8 } from 'fflate';
if (!globalThis.indexedDB || (await initialized())) throw Error('需要全新的测试 IndexedDB');
const secret = () => randomBytes(24).toString('hex') + '#Qa4';
const password = secret(),
  newPassword = secret();
const call = (action, q = {}) => deviceReport(action, q, config);
const row = { id: 'report-one', rev: 0, data: example() };
await assert.rejects(setup('Owner', '123', 'A'));
await setup('Owner', password, 'A');
await assert.rejects(setup('Owner', password, 'A'));
await manage('新增企业', { org: 'B' });
for (const [name, org, role] of [
  ['Alice', 'A', 'operator'],
  ['Bob', 'B', 'operator'],
  ['Review', 'A', 'reviewer'],
])
  await manage('新增账号', { name, org, role, password });
assert.equal((await directory()).users.length, 3);
await manage('设置', { days: '30', tag: '2026.12', fullTitle: '示例完整报告', shortTitle: '示例简明报告' });
await logout();
await assert.rejects(login('Owner', 'wrong'));
await login('Alice', password);
await assert.rejects(manage('新增企业', { org: 'C' }));
await assert.rejects(directory());
const storage = scopedStorage();
storage.setItem('cbam-workspace-v1', '企业 A 的独立设施');
storage.setItem('cbam-local-records-v1', '核算历史 A');
await saved();
const draft = await call('暂存', row);
assert.equal(draft.status, '暂存');
const generated = await call('生成', { ...row, rev: 1 });
assert(strFromU8(unzipSync(word(generated.versions[0]))['word/document.xml']).includes('示例完整报告'));
await logout();
await login('Review', password);
assert.deepEqual(await call('list'), []);
assert.throws(() => scopedStorage());
await logout();
await login('Alice', password);
assert.equal(scopedStorage().getItem('cbam-workspace-v1'), '企业 A 的独立设施');
assert.equal(scopedStorage().getItem('cbam-local-records-v1'), '核算历史 A');
await call('提交', { ...row, rev: 2 });
await assert.rejects(call('驳回', { ...row, rev: 3, reason: '无权' }));
await assert.rejects(call('删除', { ...row, rev: 3 }));
await logout();
await login('Bob', password);
assert.deepEqual(await call('list'), []);
assert.equal(scopedStorage().getItem('cbam-workspace-v1'), null);
await assert.rejects(call('删除', { ...row, rev: 3 }));
await call('暂存', { ...row, data: summaryOf(row.data) });
await logout();
await login('Review', password);
const view = await call('list');
assert.equal(view.length, 1);
assert.equal(view[0].status, '已提交');
assert.equal(view[0].versions.length, 0);
for (const action of ['暂存', '生成', '提交', '删除', '驳回', '归档', '导出'])
  await assert.rejects(call(action, { ...row, rev: 3, version: 0, reason: '拒绝' }));
await logout();
await login('Owner', password);
await selectCompany('B');
assert.equal((await call('list'))[0].status, '暂存');
await selectCompany('A');
await call('驳回', { ...row, rev: 3, reason: '补充资料' });
await manage('停用', { name: 'Alice' });
await logout();
await assert.rejects(login('Alice', password));
await login('Owner', password);
await manage('启用', { name: 'Alice' });
await manage('重设密码', { name: 'Alice', password: newPassword });
assert((await auditLog()).some((x) => x.action === '提交'));
await logout();
await assert.rejects(login('Alice', password));
await login('Alice', newPassword);
assert.equal((await call('list'))[0].reason, '补充资料');
await manage('password', { current: newPassword, password });
await logout();
await login('Alice', password);
assert.equal(session().days, 30);
await call('提交', { ...row, rev: 4 });
await logout();
await login('Owner', password);
await call('归档', { ...row, rev: 5 });
await call('删除', { ...row, rev: 6 });
const start = performance.now();
for (let i = 0; i < 100; i++) await call('生成', { ...row, id: 'audit-report-' + i });
assert.equal((await call('list')).length, 100);
console.log('100 saved reports + query (ms)', Math.round(performance.now() - start));
await logout();
const db = await new Promise((resolve) => {
  const r = indexedDB.open('cbam-accounts-v1');
  r.onsuccess = () => resolve(r.result);
});
const state = await new Promise((resolve) => {
  const r = db.transaction('vault').objectStore('vault').get('state');
  r.onsuccess = () => resolve(r.result);
});
for (const value of ['企业 A 的独立设施', '核算历史 A', '示例铝业', 'Alice', password])
  assert(!JSON.stringify(state).includes(value));
db.close();
assert.deepEqual(
  rankShares([{ amount: 200000 }, { amount: 113000 }]).map((x) => x.share),
  ['63.898', '36.102'],
);
assert.equal(
  rankShares([1, 1, 1].map((amount) => ({ amount })))
    .reduce((s, x) => s + Number(x.share), 0)
    .toFixed(3),
  '100.000',
);
assert.equal(rankShares([1, 1, 1, 1, 1, 1].map((amount) => ({ amount }))).length, 5);
assert.equal(inspect(importFiling(example()), config).filter((x) => !x.warn).length, 0);
assert.throws(() => importFiling({ goods: [{ cn: {} }] }));
console.log('PASS local account grants, passwords, history, data isolation, 100 reports and precision');
