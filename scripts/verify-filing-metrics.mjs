import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import {
  example,
  inspect,
  linkedSummary,
  summaryOf,
  recalculate,
  metricDetails,
  importFiling,
  project,
  logic,
} from '../lib/filing.mjs';
import { fuelSource } from '../lib/filing-sources.mjs';
import { transition } from '../lib/filing-actions.mjs';
import { word, bundle } from '../browser/filing-word.mjs';
import config from '../lib/config.json' with { type: 'json' };

const ref = example(),
  processName = 'Aluminum products',
  route = 'All production routes';
const foil = { process: processName, cn: '76071111', name: '精箔', unit: 't', amount: 352 };
const ingot = { cn: '76011010', country: 'China', name: '铝锭' };
const sources = [
  ['天然气燃烧', 23.02, 48, 56.1, '1000 Nm³'],
  ['柴油燃烧', 1.03, 43, 74.1, 't'],
  ['液化石油气燃烧', 0.67, 47.3, 63.1, 't'],
].map(([name, activity, ncv, ef, unit]) => fuelSource(processName, { name, activity, ncv, ef, unit }));
const trial = {
  ...ref,
  period: '2025',
  operator: '示例铝箔企业',
  facility: '精箔生产设施',
  author: '示例填报人',
  registration: 'DEMO20250001',
  registry: 'DEMO-2025',
  processes: [{ process: processName, route }],
  topGoods: [{ ...foil, share: '100' }],
  fuels: sources.map(({ name }) => ({ name })),
  materials: [{ name: '铝锭' }],
  total: '51',
  output: 352,
  goods: [
    {
      ...foil,
      direct: '2.490',
      quality: '默认值',
      share: '100',
      composition: '不适用',
      annex: '是',
      free: '0',
      confirmed: '是',
      freeMethod: '按试填材料记录，铝锭与精箔加工的基准值分别为 1.423 和 0.166 tCO₂e/t。',
    },
  ],
  purchasedTotal: 264,
  buy: [{ ...ingot, process: processName, amount: 264 }],
  defaults: [{ ...ingot, value: 3 }],
  electricityByProcess: [{ process: processName, electricity: 479 }],
  usedPrecursors: [{ ...ingot, process: processName, amount: 264 }],
  sources,
  routeOutput: [{ ...foil, route }],
  formula: '',
};
trial.formula = '【自动】' + logic(trial);
const official = importFiling(trial);
const assertMetrics = (d, direct, share, index = 0) => {
  const g = d.goods[index];
  assert.deepEqual([g.direct, g.share], [direct, share]);
};
const test = (patch, direct, share) => assertMetrics(recalculate({ ...trial, ...patch }), direct, share);
assertMetrics(official, '2.44111', '92.17');
assert.equal(official.goods[0].quality, '混合');
assert.equal(official.topGoods[0].share, '100');
assert.equal(official.total, '51');
assert.equal(metricDetails(official)[0].defaults, '792.00000');
assert.equal(metricDetails(official)[0].total, '859.26985');
assert.equal(trial.goods[0].direct, '2.490');
test({ total: 9999 }, '2.44111', '92.17');
test({ goods: [{ ...foil, amount: 704 }] }, '1.22055', '92.17');
test({ defaults: [{ ...ingot, value: 3.3 }], period: '2026' }, '2.66611', '92.83');
test({ hasDefaults: '无' }, '', '');
test({ hasDefaults: '无', actuals: [{ ...ingot, direct: 3 }] }, '2.44111', '0.00');
test({ buy: [{ ...ingot, process: processName, amount: 0 }], purchasedTotal: 0 }, '0.19111', '0.00');
test({ sources: [] }, '', '');
test({ sources: [{ ...sources[0], allocated: 0 }] }, '2.25000', '100.00');
test({ sources: [{ ...sources[0], allocated: 0 }], buy: [], defaults: [], purchasedTotal: 0 }, '0.00000', '0.00');
test({ goods: [{ ...foil, amount: 0 }] }, '', '');
test({ goods: [{ ...foil, process: '' }] }, '2.44111', '92.17');
test({ sources: [{ ...sources[0], allocated: 88 }] }, '2.50000', '90.00');
test(
  {
    buy: [{ ...ingot, process: processName, amount: 0.25 }],
    defaults: [{ ...ingot, value: 1 }],
    sources: [{ ...sources[0], allocated: 0.75 }],
    goods: [{ ...foil, amount: 30000 }],
  },
  '0.00003',
  '25.00',
);
const mixed = {
  ...trial,
  buy: [...trial.buy, { ...ingot, country: 'France', process: processName, amount: 8 }],
  actuals: [{ ...ingot, country: 'France', direct: 2 }],
};
assertMetrics(recalculate(mixed), '2.48656', '90.49');
const chain = {
  ...trial,
  processes: [...trial.processes, { process: '下游', route: '铝加工' }],
  own: [{ ...foil, process: '下游', amount: 176 }],
  goods: [...trial.goods, { ...foil, process: '下游', cn: '76041090', name: '型材', amount: 176 }],
  sources: [...sources, { ...sources[0], process: '下游', allocated: '10' }],
};
const downstream = metricDetails(chain)[1];
assert.equal(downstream.defaults, '396.00000');
assert.equal(downstream.total, '439.63493');
const split = {
  ...trial,
  goods: [
    { ...foil, amount: 100 },
    { ...foil, amount: 252 },
  ],
};
assert(metricDetails(split)[0].split);
assertMetrics(recalculate(split), '', '');
split.goods[0] = { ...split.goods[0], allocatedTotal: '100', defaultTotal: '25' };
assertMetrics(recalculate(split), '1.00000', '25.00');
split.goods[0].defaultTotal = '125';
assertMetrics(recalculate(split), '', '');
const user = { role: 'local', name: 'QA' };
const generate = (data, id) => transition(null, { data, id, action: '生成', rev: 0 }, user, config);
const full = generate(trial, 'sample-full');
const short = generate(linkedSummary(full.data, null, full.id), 'sample-short');
assertMetrics(recalculate(summaryOf(trial)), '2.44111', '92.17');
assert(!('allocatedTotal' in short.data.goods[0]));
test({ buy: [], purchasedTotal: 0 }, '', '');
const standalone = recalculate({
  ...short.data,
  syncSource: undefined,
  goods: short.data.goods.map((x) => ({ ...x, allocatedTotal: 859.26985, defaultTotal: 792 })),
});
assertMetrics(standalone, '2.44111', '92.17');
assert(!('sources' in short.data.syncSource));
assert.equal(short.data.syncId, full.id);
assert(!('syncId' in importFiling(short.data)));
assert(!('allocatedTotal' in project(standalone, false).goods[0]));
const refreshed = linkedSummary(
  { ...full.data, period: '2026', defaults: [{ ...ingot, value: 3.3 }] },
  short.data,
  full.id,
);
assertMetrics(refreshed, '2.66611', '92.83');
const versions = [full, short].map((item) => {
  assertMetrics(item.data, '2.44111', '92.17');
  assert.deepEqual(
    inspect(item.data, config).filter((x) => !x.warn),
    [],
  );
  return item.versions[0];
});
const unpack = (bytes) => strFromU8(unzipSync(bytes)['word/document.xml']);
const batch = Object.values(unzipSync(bundle(versions).bytes));
const dir = process.env.CBAM_QA;
if (dir) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'foil.json'), JSON.stringify(trial, null, 2));
}
for (const [i, version] of versions.entries()) {
  const bytes = word(version),
    body = unpack(bytes);
  assert.equal(unpack(batch[i]), body);
  assert(body.includes('2.44111 tCO₂e/t') && body.includes('92.17 %'));
  assert(body.includes('默认值排放占比'));
  assert(!body.includes('2.49000'));
  if (dir) writeFileSync(join(dir, i ? 'summary.docx' : 'full.docx'), bytes);
}
console.log(
  'PASS full and short Word, batch, lifecycle, precision, hidden rows, independent summary, allocation, mixed and upstream defaults. SEE 2.44111 · 92.17%',
);
