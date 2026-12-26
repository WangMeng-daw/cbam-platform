import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import config from '../lib/config.json' with { type: 'json' };
import {
  example,
  recalculate,
  fresh,
  inspect,
  project,
  gasTypes,
  switches,
  matchDefault,
  baseReference,
  logic,
  linkedSummary,
  importFiling,
  productList,
  layout,
} from '../lib/filing.mjs';
import { fuelSource } from '../lib/filing-sources.mjs';
import { transition } from '../lib/filing-actions.mjs';
import { word } from '../browser/filing-word.mjs';
import { reviewPacket } from '../lib/filing-review.mjs';
import { validate } from '../review-service/guard.mjs';

const a = example();
const errors = (d) => inspect(d, config).filter((x) => !x.warn);
const ok = (d) => assert.deepEqual(errors(d), []);
const bad = (d, id) =>
  assert(
    errors(d).some((x) => x.id === id),
    id,
  );
const xml = (d) => {
  const result = transition(
    null,
    { id: 'revision-qa', action: '生成', data: d, rev: 0 },
    { role: 'local', name: 'QA' },
    config,
  );
  return strFromU8(unzipSync(word(result.versions[0]))['word/document.xml']);
};
const processName = 'Aluminum products',
  route = 'All production routes';
const product = { cn: '76071111', name: '精箔', process: processName };
const purchased = { cn: '76011010', name: '铝锭', country: 'China' };
const draft = {
  ...fresh(),
  processes: [{ process: processName, route }],
  topGoods: [{ ...product, process: '挤压', share: 100 }],
  output: '352',
  buy: [{ ...purchased, process: processName, amount: 264 }],
};
for (const id of ['processes-0-process', 'topGoods-0-process', 'topGoods-0-cn', 'buy-0-cn', 'main-0-output'])
  assert(!inspect(draft, config).some((x) => x.id === id), id);
bad({ ...draft, topGoods: [{ ...product, cn: '76071' }] }, 'topGoods-0-cn');
bad({ ...draft, buy: [{ cn: 'abc' }] }, 'buy-0-cn');

const options = {
  ...a,
  fuels: [
    { name: '天然气', share: '' },
    { name: '柴油', share: 10 },
  ],
  materials: [{ name: '铝锭' }],
  continuous: '是',
  gases: 'CO₂',
  largest: [{ name: '源流' }],
  grid: '是',
  supply: [{ name: '公共电网', supplier: '供电单位', country: 'China' }],
  factors: '适用',
  electricFactors: [{ name: '公共电网', country: 'China', factor: '0.210' }],
  consumption: '适用',
  allPower: 10,
  goods: [{ ...a.goods[0], process: '', scrap: '', treated: '', other: '', industryValues: '合金成分 A' }],
};
ok(options);
ok(linkedSummary(options));
bad({ ...options, electricFactors: [{ ...options.electricFactors[0], electricity: 2 }] }, 'main-0-allPower');
bad({ ...options, goods: [{ ...options.goods[0], other: 101 }] }, 'goods-0-other');
bad({ ...options, fuels: [{ name: '燃料', share: 102 }] }, 'fuels-0-share');
bad({ ...options, largest: [{ name: '源流', total: '-1' }] }, 'largest-0-total');
for (let mask = 0; mask < 8; mask++) {
  const gasKinds = gasTypes.filter((_, i) => mask & (1 << i)),
    d = { ...a, gas: '是', gasKinds };
  if (!mask) bad(d, 'main-0-gasKinds');
  else if (mask === 1) ok(d);
  else bad(d, 'main-0-gasSite');
  if (mask) {
    const value = importFiling({ ...d, gasSite: '关联设施测试' });
    ok(value);
    assert.equal('gasSite' in value, mask > 1);
    assert.equal(xml(value).includes('关联设施测试'), mask > 1);
    assert.equal(project({ ...value, gas: '否' }).gasKinds, undefined);
  }
}
for (const [key, flag] of Object.entries(switches)) {
  const own = ['own', 'ownFacility'].includes(key);
  const on = own ? '适用' : '有',
    off = own ? '不适用' : '无';
  const row = {
    ...a,
    [key]: [{ name: '隐藏值测试', details: '隐藏值测试', process: '隐藏值测试', operator: '隐藏值测试' }],
  };
  assert.equal(project(row)[flag], on);
  bad({ ...row, [flag]: on, [key]: [] }, 'add-' + key);
  const hidden = { ...row, [flag]: off };
  ok(hidden);
  assert(!Object.hasOwn(project(hidden), key));
  assert(!xml(hidden).includes('隐藏值测试'));
  assert(
    !layout(hidden)
      .flatMap((x) => x.sections)
      .some((b) => b.key === key),
  );
  validate(reviewPacket(row, inspect(row, config)).body);
}
for (const [year, expected] of [
  [2026, 3.3],
  [2027, 3.6],
  [2028, 3.9],
  [2030, 3.9],
]) {
  const ref = matchDefault(config, purchased.cn, 'China', year);
  assert.equal(ref.value, expected);
  assert.equal(ref.base, 3);
}
assert.equal(matchDefault(config, purchased.cn, 'China', 2025), undefined);
assert.equal(baseReference(config, purchased.cn, 'China').base, 3);
const v3 = config.defaults.filter((x) => x.country === 'China' && x.source?.includes('默认值（铝产品）V3'));
assert.equal(new Set(v3.map((x) => x.cn)).size, 58);
for (const r of v3) assert(Math.abs(r.base * (1 + Math.min(r.year - 2025, 3) / 10) - r.value) < 0.001001);
const sources = [
  ['天然气', '23.02', 48, 56.1],
  ['柴油', '1.03', 43, 74.1],
  ['液化石油气', '0.67', 47.3, 63.1],
].map(([name, activity, ncv, ef]) =>
  fuelSource(processName, { name, unit: name === '天然气' ? '1000Nm3' : 't', activity, ncv, ef }),
);
const full = {
  ...options,
  ...draft,
  period: '2026',
  type: a.type,
  operator: a.operator,
  registration: a.registration,
  address: a.address,
  facility: a.facility,
  registry: a.registry,
  locode: a.locode,
  siteAddress: a.siteAddress,
  lat: a.lat,
  lon: a.lon,
  author: a.author,
  total: '51',
  purchasedTotal: 264,
  defaults: [{ ...purchased, value: 3.3 }],
  goods: [
    {
      ...options.goods[0],
      ...product,
      process: '',
      amount: 352,
      direct: '2.66611',
      quality: '混合',
      share: '92.8',
    },
  ],
  usedPrecursors: [{ process: processName, ...purchased, amount: '264' }],
  sources,
  hasOwn: '不适用',
  hasOwnFacility: '不适用',
  hasUsedPrecursors: '有',
};
full.routeOutput = productList(full);
full.formula = '【自动】' + logic(full);
ok(full);
bad({ ...full, defaults: [{ ...purchased, value: 1.423 }] }, 'defaults-0-value');
bad({ ...full, output: 351 }, 'main-0-output');
assert(errors({ ...full, output: 351 }).some((x) => x.message.includes('31') && x.message.includes('352')));
bad({ ...full, routeOutput: [{ ...full.routeOutput[0], amount: 353 }] }, 'routeOutput-0-amount');
bad({ ...full, routeOutput: [{ ...full.routeOutput[0], route: '其他' }] }, 'routeOutput-0-route');
const routes = {
  ...full,
  processes: [...full.processes, { process: 'B', route: '压延' }],
  routeOutput: [
    { ...full.routeOutput[0], amount: 250 },
    { ...full.routeOutput[0], amount: 102, process: 'B', route: '压延' },
  ],
};
ok(routes);
const special = {
  ...full,
  industry: '其他',
  goods: [{ ...full.goods[0], unit: '件' }],
  routeOutput: [{ ...full.routeOutput[0], unit: '件', altUnit: '件', altAmount: 352 }],
};
ok(special);
assert(xml(special).includes('352 件') && xml(special).includes('34(b)'));
bad({ ...special, routeOutput: [{ ...special.routeOutput[0], altAmount: '' }] }, 'routeOutput-0-altAmount');
const text = xml({ ...full, reviewSummary: '复核段落一。\n复核段落二。' });
for (const v of [
  '30 · 分工艺',
  '31 · 按工艺',
  '34 · 分生产',
  '35 · 行业',
  '合金成分 A',
  '18 ·',
  '19 ·',
  '27 ·',
  '51.00000',
  '67.26985',
  '61.98826',
  '3.28189',
  '1.99970',
  '352 t',
  '264 t',
  '3.30000',
  '低位热值',
  '复核段落二',
])
  assert(text.includes(v), v);
assert(!text.includes('34(b)'));
const trial = {
  ...full,
  period: '2025',
  defaults: [{ ...purchased, value: 3 }],
  goods: [{ ...full.goods[0], quality: '默认值', share: 100, direct: '2.490' }],
};
ok(trial);
assert(inspect(trial, config).some((x) => x.id === 'goods-0-direct' && x.warn && x.message.includes('2.44111')));
assert(!inspect(full, config).some((x) => x.id === 'goods-0-direct'));
const refreshed = recalculate(trial);
assert.deepEqual(
  [refreshed.goods[0].direct, refreshed.goods[0].share, refreshed.goods[0].quality],
  ['2.44111', '92.17', '混合'],
);
const oldVersion = strFromU8(
  unzipSync(word({ data: trial, time: '2026-12-25', layoutVersion: 2, number: 1, template: 'IV' }))[
    'word/document.xml'
  ],
);
assert(oldVersion.includes('2.49000'));
for (const data of [trial, linkedSummary(trial)]) {
  const rendered = xml(data);
  assert(!rendered.includes('2.49000'));
  for (const value of ['2.44111', '92.17 %', '3.00000', '51.00000', '67.26985'])
    assert(rendered.includes(value), value);
}
const summary = linkedSummary(full);
ok(summary);
const brief = xml(summary);
for (const v of ['51.00000', '67.26985', '3.30000', '352 t']) assert(brief.includes(v), v);
assert(!brief.includes('低位热值'));
bad({ ...summary, total: 50 }, 'main-0-total');
for (const report of [
  full,
  summary,
  special,
  options,
  routes,
  { ...full, period: '2025', defaults: [{ ...purchased, value: 3 }] },
]) {
  const stored = project(report);
  ok(stored);
  assert.deepEqual(project(stored), stored);
  const packet = reviewPacket(stored, inspect(stored, config));
  validate(packet.body);
  assert(!JSON.stringify(packet.body).includes('合金成分 A'));
}
console.log(
  'PASS 19 revision notes · optional data, gas combinations, independent questions, route totals, V3 basis, multi-source formulas, full/short Word, review packet',
);
