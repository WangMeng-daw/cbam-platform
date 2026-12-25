import assert from 'node:assert/strict';
import { fresh, productValue, rounded } from '../lib/filing.mjs';
import { appendFuelSources, fuelSource, processTotals, sourceSum } from '../lib/filing-sources.mjs';

const process = '精轧';
const fuel = { name: '天然气燃烧', unit: '1000Nm3', activity: '23.02', ncv: '48', ef: '56.1' };
const rows = [
  fuel,
  { name: '柴油燃烧', unit: 't', activity: '1.03', ncv: '43', ef: '74.1' },
  { name: '液化石油气燃烧', unit: 't', activity: '0.67', ncv: '47.3', ef: '63.1' },
].map((r) => fuelSource(process, r));
assert.deepEqual(
  rows.map((r) => r.factor),
  ['2.6928', '3.1863', '2.98463'],
);
assert.deepEqual(
  rows.map((r) => r.emissions),
  ['61.98826', '3.28189', '1.99970'],
);
for (const r of rows) {
  assert.equal(r.emissions, productValue(r));
  assert.equal(r.allocated, r.emissions);
  assert.match(r.detail, /低位热值 .+ × 排放因子 .+ ÷ 1000/);
}
const initial = { ...fresh(), total: '51', indirect: '9', formula: '手动填写' };
assert.deepEqual(processTotals(initial), []);
assert.deepEqual(processTotals({}), []);
const draft = appendFuelSources(initial, rows);
assert.equal(initial.sources.length, 1);
assert.equal(draft.sources.length, 3);
assert.equal(draft.total, '51');
assert.equal(draft.indirect, '9');
assert.equal(draft.formula, initial.formula);
const expected = { process, direct: '67.26985', indirect: '0.00000', count: 3 };
assert.deepEqual(processTotals(draft), [expected]);
assert.equal(rounded(sourceSum(draft.sources, 'allocated'), 2), '67.27');

const existing = [
  { process: '熔铸', method: '测量法', emissions: '21', allocated: '9.1', indirect: '0.000005' },
  { process: '熔铸', method: '其他方法', emissions: '8', allocated: 0, indirect: 2 },
];
const combined = appendFuelSources({ ...draft, sources: existing }, rows);
assert.deepEqual(processTotals(combined), [
  { process: '熔铸', direct: '9.10000', indirect: '2.00001', count: 2 },
  expected,
]);
assert.equal(sourceSum(combined.sources, 'allocated'), '76.36985');
assert.equal(appendFuelSources(draft, []), draft);
assert.equal(fuelSource(process, { ...fuel, activity: 0 }).emissions, '0.00000');
assert.equal(fuelSource(process, { ...fuel, activity: '.5', ncv: '10', ef: '1.0005' }).emissions, '0.00501');
for (const invalid of [{ activity: '' }, { activity: '-1' }, { ncv: '0' }, { ef: 'nan' }, { unit: '  ' }])
  assert.equal(fuelSource(process, { ...fuel, ...invalid }), null);
console.log('第 16、29、30 题多源流核算通过，直接排放合计 67.26985 tCO₂e，第 7 题保留原值。');
