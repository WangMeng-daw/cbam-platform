import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import {
  criteria,
  example,
  fresh,
  inspect,
  project,
  types,
  summaryOf,
  logic,
  layout,
  fromCalculation,
} from '../lib/filing.mjs';
import { transition } from '../lib/filing-actions.mjs';
import { bundle } from '../browser/filing-word.mjs';
import config from '../lib/config.json' with { type: 'json' };
const issue = (d) => inspect(d, config).filter((x) => !x.warn);
const a = example(),
  b = summaryOf(a);
assert.equal(layout(a).length, 6);
assert.equal(issue(a).length, 0);
assert.equal(issue({ ...a, total: 0 }).length, 0);
assert(
  inspect({ ...a, sources: [{ ...a.sources[0], allocated: 0 }] }, config).some(
    (x) => x.warn && x.id === 'sources-0-allocated',
  ),
);
assert.equal(issue(b).length, 0);
assert(issue(fresh()).length > 10);
assert(issue(fresh(types[1])).length > 5);
const variant = (key, patch) => ({ ...a, [key]: [{ ...a[key][0], ...patch }] });
for (const bad of [
  { ...a, total: -1 },
  { ...a, locode: 'CN' },
  { ...a, lat: 91 },
  { ...a, lon: -181 },
  { ...a, address: '中文' },
  { ...a, registry: '' },
  { ...a, output: 0 },
  { ...a, purchasedTotal: 1 },
  { ...a, continuous: '是' },
  { ...a, zero: '是' },
  { ...a, heat: '是' },
  { ...a, power: '是' },
  { ...a, grid: '是' },
  { ...a, gas: '是' },
  { ...a, transfer: '是' },
  { ...a, imported: '是' },
  { ...a, factors: '适用' },
  { ...a, recent: '适用', months: 14 },
  { ...a, topGoods: Array(6).fill(a.topGoods[0]) },
  variant('goods', { share: 101 }),
  variant('goods', { scrap: -1 }),
  variant('goods', { cn: '7601' }),
  variant('goods', { annex: '否' }),
  variant('goods', { quality: '默认值' }),
  variant('sources', { allocated: -1 }),
  variant('sources', { factor: 55 }),
  variant('sources', { activity: -1 }),
  { ...b, total: 3 },
  { ...a, industry: '化肥' },
  { ...a, defaults: [{ cn: '76011010', country: 'China', name: '铝锭', value: '3.301' }] },
  { ...a, formula: '【自动】' + logic(a) + '1' },
])
  assert(issue(bad).length, JSON.stringify(bad));
assert(!issue({ ...a, formula: '【自动】' + logic(a) }).length);
assert(!issue({ ...a, defaults: [{ cn: '76011010', country: 'China', name: '铝锭', value: 3.3 }] }).length);
assert(
  !issue({
    ...variant('goods', { annex: '否', realShare: 20, defaultShare: 80, verified: '是', indirect: 0 }),
    indirect: 0,
    sources: [{ ...a.sources[0], indirect: 0 }],
  }).length,
);
const loaded = fromCalculation(
  { year: 2026 },
  { products: [{ name: 'A', production: 100, see: 8, direct: 5, sefa: 1, netEmissions: 700, cn: '76041090' }] },
  config,
);
assert.equal(loaded.total, '5');
assert.equal(loaded.goods[0].direct, '0.05000'); // 5 tCO₂e attributed to 100 t, ignore stale SEE
assert.equal(loaded.goods[0].share, '0.00');
assert.equal(loaded.output, '100');
const e = {
  ...a,
  imported: '是',
  connection: '是',
  standard: '是',
  addendum: '附录已送核查',
  importFactor: '0.123',
  annexes: ['DE912', 'FR811'].map((eori) => ({ eori, clauses: criteria, quantity: 10, evidence: '已提交' })),
};
assert.equal(issue(e).length, 0);
assert(!project({ ...e, imported: '否' }).annexes);
const v = (data) => ({ data, time: new Date().toISOString(), template: 'Test' });
const xml = (bytes) => strFromU8(unzipSync(bytes)['word/document.xml']);
const start = performance.now(),
  file = bundle([v(a)]);
console.log('Single report ms', Math.round(performance.now() - start));
assert(xml(file.bytes).includes('112.20000'));
assert(!xml(bundle([v(b)]).bytes).includes('天然气燃烧'));
const files = Object.values(unzipSync(bundle([v(e)]).bytes)).map(xml);
assert.equal(files.length, 3);
assert(!files[0].includes('DE912'));
assert(files[1].includes('DE912') && !files[1].includes('FR811'));
assert(files[2].includes('FR811') && !files[2].includes('DE912'));
if (process.env.SAMPLE_DIR)
  for (const d of [a, b, e]) {
    const f = bundle([v(d)]);
    writeFileSync(process.env.SAMPLE_DIR + '/' + f.name, f.bytes);
  }
const id = 'demo-12345',
  op = { name: 'Operator', role: 'operator', org: 'A' },
  save = { id, data: a, action: '暂存', rev: 0 };
const row = transition(null, save, op, config);
assert.throws(() => transition(row, save, op, config));
assert.throws(() => transition(null, { ...save, action: '生成', data: fresh() }, op, config));
assert(transition(row, { id, action: '删除', rev: 1 }, op, config).deleted);
const pw = 'Test!' + randomBytes(14).toString('hex') + '4a',
  port = 23000 + Math.floor(Math.random() * 15000);
const server = spawn(process.execPath, ['scripts/filing-server.mjs'], {
  env: {
    ...process.env,
    REPORT_DB: ':memory:',
    REPORT_KEY: randomBytes(32).toString('hex'),
    REPORT_HTTP_LOCAL: '1',
    REPORT_PASSWORD: pw,
    PORT: String(port),
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const base = 'http://127.0.0.1:' + port;
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Server stopped');
    }),
  ]);
  assert((await (await fetch(base)).text()).includes('cbam-team'));
  async function call(cookie, action, data = {}, fail = false) {
    const r = await fetch(base + '/filings', {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json', 'X-Filing': '1' },
      body: JSON.stringify({ ...data, action }),
    });
    const out = await r.json();
    assert.equal(r.ok, !fail, action + ' ' + out.error);
    return action === 'login' ? r.headers.get('set-cookie').split(';')[0] : out;
  }
  const login = (name) => call('', 'login', { name, password: pw }),
    admin = await login('admin');
  for (const [name, org, role] of [
    ['Alice', 'A', 'operator'],
    ['Bob', 'B', 'operator'],
    ['Carol', 'A', 'reviewer'],
  ])
    await call(admin, 'create', { name, role, org, password: pw });
  const [alice, bob, carol] = await Promise.all(['Alice', 'Bob', 'Carol'].map(login));
  await call(alice, '暂存', save);
  assert.equal((await call(carol, 'list')).length, 0);
  await call(alice, '提交', { id, rev: 1, data: a });
  assert.equal((await call(bob, 'list')).length, 0);
  assert.equal((await call(carol, 'list')).length, 1);
  await call(bob, '导出', { id, rev: 2, version: 0 }, true);
  await call(carol, '暂存', { id, rev: 2, data: b }, true);
  await call(alice, '删除', { id, rev: 2 }, true);
  await call(carol, '驳回', { id, rev: 2, reason: '核对工艺' }, true);
  await call(admin, '驳回', { id, rev: 2, reason: '核对工艺' });
  const returned = await call(alice, '提交', { id, rev: 3, data: a });
  assert.equal(returned.versions.length, 2);
  assert.equal(returned.reason, '核对工艺');
  await call(admin, '归档', { id, rev: 4 });
  await call(alice, '暂存', { id, rev: 5, data: a }, true);
  await call(admin, '删除', { id, rev: 5 });
  const t = performance.now();
  await Promise.all(Array.from({ length: 100 }, (_, i) => call(alice, '暂存', { ...save, id: id + '-' + i })));
  assert.equal((await call(alice, 'list')).length, 100);
  console.log('100 concurrent writes + list ms', Math.round(performance.now() - t));
  if (process.env.TEST_USERS === '100') {
    const actors = [];
    for (let i = 0; i < 100; i += 4) {
      const group = await Promise.all(
        Array.from({ length: 4 }, async (_, j) => {
          const name = 'Demo' + (i + j);
          await call(admin, 'create', { name, role: 'operator', org: 'test' + (i + j), password: pw });
          return login(name);
        }),
      );
      actors.push(...group);
    }
    const started = performance.now();
    await Promise.all(
      actors.map(async (cookie, i) => {
        const report = { ...save, id: id + '-team-' + i };
        await call(cookie, '暂存', report);
        await call(cookie, '提交', { ...report, rev: 1 });
        const list = await call(cookie, 'list');
        assert.equal(list.length, 1);
        assert.equal(list[0].id, report.id);
      }),
    );
    console.log('100 separate sessions save + submit + read ms', Math.round(performance.now() - started));
  }
  console.log('PASS forms, validation, lifecycle, DOCX, annex isolation, team permissions and history');
} finally {
  server.kill();
}
