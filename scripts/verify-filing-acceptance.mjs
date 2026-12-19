import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { unzipSync, strFromU8 } from 'fflate';
import { calculate } from '../lib/engine.mjs';
import config from '../lib/config.json' with { type: 'json' };
import { bundle, word } from '../browser/filing-word.mjs';
import { transition } from '../lib/filing-actions.mjs';
import {
  example,
  fromCalculation,
  inspect,
  project,
  linkedSummary,
  summaryOf,
  logic,
  matchDefault,
  criteria,
  types,
  layout,
  routes,
  importFiling,
} from '../lib/filing.mjs';
import { reviewPacket } from '../lib/filing-review.mjs';
import { validate } from '../review-service/guard.mjs';
const dir = process.env.CBAM_QA;
if (dir) mkdirSync(dir, { recursive: true });
const save = (file, bytes) => {
  if (dir) writeFileSync(dir + '/' + file, bytes);
};
const xml = (bytes) => strFromU8(unzipSync(bytes)['word/document.xml']);
const user = { name: '测试运营商', role: 'operator', org: '测试企业' };
const generate = (data, n = '0001') =>
  transition(null, { id: 'test-' + n, rev: 0, data, action: '生成' }, user, config).versions[0];
const problems = (d) => inspect(d, config).filter((x) => !x.warn);
const invalid = (d, id) => {
  assert(
    problems(d).some((x) => x.id === id),
    id,
  );
  assert.throws(() => generate(d));
};
const clean = (d) => {
  assert.deepEqual(problems(d), []);
  validate(reviewPacket(d, inspect(d, config)).body);
};
const a = example();
const test = {
  ...a,
  grid: '是',
  supply: [{ name: '公共电网', supplier: '测试供电企业', country: 'China', electricity: 20 }],
  consumption: '适用',
  allPower: 20,
  used: '适用',
  usedPower: 12,
  electricityByProcess: [{ process: '挤压', electricity: 12 }],
  factors: '适用',
  electricFactors: [{ name: '公共电网', country: 'China', electricity: 20, factor: 0.506 }],
  continuous: '是',
  gases: 'CO₂',
  largest: [{ name: '测量源', total: 112.2 }],
  sources: [{ ...a.sources[0], method: '测量法', name: '测量源' }],
};
clean(test);
invalid({ ...test, largest: [{ name: '测量源', total: 123 }] }, 'largest-0-total');
invalid({ ...test, usedPower: 21 }, 'main-0-usedPower');
invalid({ ...test, allPower: 22 }, 'main-0-allPower');
invalid({ ...test, goods: [{ ...a.goods[0], unit: 'kg' }] }, 'goods-0-unit');
invalid({ ...test, topGoods: [...test.topGoods, ...test.topGoods] }, 'topGoods-1-cn');
for (const [key, detail, off] of [
  ['factors', 'electricFactors', '不适用'],
  ['grid', 'supply', '否'],
  ['used', 'usedPower', '不适用'],
  ['continuous', 'largest', '否'],
])
  assert(!Object.hasOwn(project({ ...test, [key]: off }), detail));
const codes = {
  Vietnam: 'Viet Nam',
  'Korea, Republic of': 'Korea, Republic of (South Korea',
  'Bolivia, Plurinational State of': 'Bolivia',
  'Syrian Arab Republic': 'Syria',
};
for (const [label, name] of Object.entries(codes)) {
  const r = config.defaults.find((x) => x.country === name);
  if (r) assert.equal(matchDefault(config, r.cn, label, r.year).value, r.value);
}
const purchase = {
  ...a,
  purchasedTotal: 5,
  buy: [{ process: '挤压', cn: '76011010', name: '铝坯', country: 'China', amount: 5 }],
  defaults: [{ cn: '76011010', name: '铝坯', country: 'China', value: '3.3' }],
};
assert(
  inspect(purchase, config).some((x) => x.id === 'goods-0-direct' && x.warn && x.message.includes('0.12870')),
);
assert(
  !inspect({ ...purchase, goods: [{ ...a.goods[0], direct: 0.1287 }] }, config).some(
    (x) => x.id === 'goods-0-direct',
  ),
);
const expected = matchDefault(config, '76041010', 'Vietnam', 2026);
assert(expected);
invalid(
  { ...a, defaults: [{ cn: '76041010', country: 'Vietnam', name: '棒材', value: expected.value + 1 }] },
  'defaults-0-value',
);
for (const industry of Object.keys(routes)) {
  const params =
    {
      钢铁: { reducer: '焦炭', 锰: 1, 铬: 1, 镍: 0, 其他合金元素: 1, 废钢使用: 20, 预处理废钢: 3 },
      水泥: { clinker: 82 },
      化肥: { 纯度: 80, 含氮量: 10, 硝态氮: 2, 铵态氮: 3, 尿素态氮: 5, 其他形态氮: 0 },
    }[industry] || {};
  const g = { ...a.goods[0], ...params, unit: industry === '电力' ? 'MWh' : 't' };
  const d = { ...a, industry, goods: [g] };
  for (const report of [d, linkedSummary(d)]) {
    clean(report);
    const paths = new Set(
      layout(report).flatMap((step) =>
        step.sections.flatMap((s) =>
          (s.key ? report[s.key] || [] : [report]).flatMap((row) => s.fields(row).map((f) => f.key)),
        ),
      ),
    );
    assert.equal(paths.has('scrap'), report.type === types[0] && industry === '铝制品');
    assert.equal(paths.has('clinker'), report.type === types[0] && industry === '水泥');
  }
}
const nonAnnex = {
  ...a,
  indirect: '8.75',
  sources: [{ ...a.sources[0], indirect: '8.75' }],
  goods: [{ ...a.goods[0], annex: '否', indirect: 0.00875, realShare: 20, defaultShare: 80, verified: '是' }],
};
clean(nonAnnex);
assert.match(logic(nonAnnex), /间接排放合计 8.75000/);
invalid({ ...nonAnnex, indirect: 8 }, 'main-0-indirect');
const linked = linkedSummary(nonAnnex);
clean(linked);
assert(!('sources' in linked.syncSource));
assert(!project(linked, false).syncSource);
assert(!importFiling(linked).syncSource);
invalid({ ...linked, facility: '另一家工厂' }, 'main-0-facility');
invalid({ ...linked, goods: [{ ...linked.goods[0], direct: '12' }] }, 'goods-0-direct');
invalid({ ...linked, indirect: '25' }, 'main-0-indirect');
clean({ ...linked, goods: [{ ...linked.goods[0], direct: 0.1122 }] });
clean({ ...summaryOf(nonAnnex), facility: '独立填报' });
const annex = {
  ...test,
  imported: '是',
  connection: '是',
  standard: '是',
  importFactor: '0.132',
  addendum: '已分别提交',
  annexes: ['DE901', 'FR902'].map((eori) => ({ eori, clauses: criteria, evidence: '已提交', quantity: '50' })),
};
clean(annex);
const docs = Object.values(unzipSync(bundle([generate(annex)]).bytes));
assert.equal(docs.length, 3);
assert(!xml(docs[0]).includes('DE901') && !xml(docs[0]).includes('FR902'));
assert(xml(docs[1]).includes('DE901') && !xml(docs[1]).includes('FR902'));
save('annex.docx', docs[1]);
const id = 'acceptance-01';
let draft = transition(null, { id, data: a, action: '暂存', filename: '工厂核对.docx', rev: 0 }, user, config);
assert.equal(draft.filename, '工厂核对');
draft = transition(draft, { id, data: a, action: '生成', filename: draft.filename, rev: 1 }, user, config);
assert.equal(bundle(draft.versions).name, '工厂核对.docx');
assert(xml(word(draft.versions[0])).includes('56.100 tCO₂e/TJ'));
assert.equal(linkedSummary(nonAnnex, linked).goods[0].confirmed, '是');
const vite = await createServer({
  configFile: 'vite.pages.config.ts',
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true },
});
try {
  const { documentExampleInput } = await vite.ssrLoadModule('/lib/fields.ts');
  const input = documentExampleInput(),
    r = calculate(input, config),
    full = fromCalculation(input, r, config);
  const { registration, address, facility, registry, locode, siteAddress, lat, lon, author } = a;
  Object.assign(full, {
    registration,
    address,
    facility,
    registry,
    locode,
    siteAddress,
    lat,
    lon,
    author,
    operator: a.operator,
    demo: '是',
  });
  full.goods.forEach((g) =>
    Object.assign(g, { composition: '不适用', quality: '监测确定', share: '0', scrap: 0, treated: 0, other: 0 }),
  );
  clean(full);
  const simple = linkedSummary(full);
  simple.goods.forEach((g) => (g.confirmed = '是'));
  clean(simple);
  const start = performance.now();
  const versions = [generate(full), generate(simple)];
  const files = Object.values(unzipSync(bundle(versions).bytes));
  for (const [i, bytes] of files.entries()) {
    const body = xml(bytes);
    for (const value of ['325856.10364', '1.60286', '1.74891', '<w:tblHeader/>', '版本 V1', a.facility])
      assert(body.includes(value), value);
    if (i) {
      for (const val of ['1.38743', '0.05850', '320572.83004', '5283.27360']) assert(body.includes(val), val);
      assert(!body.includes('阳极效应 PFC'));
    } else
      for (const val of ['32903.32320', '252540.00000', '35129.50684', '192343.69802', '60.00000'])
        assert(body.includes(val), val);
    assert.equal(xml(word(versions[i])), body);
    save(i ? 'short.docx' : 'full.docx', bytes);
  }
  console.log(
    'PASS both Word files + batch + history, 325856.10364 / 1.60286 / 1.74891, generation and round-trip ms',
    Math.round(performance.now() - start),
  );
} finally {
  await vite.close();
}
console.log(
  'PASS linked and independent reports, 7 industry layouts, power, defaults, annex separation and naming',
);
