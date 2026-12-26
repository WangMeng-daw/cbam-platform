// Run with CBAM_QA set to save each ERP fixture and both generated Word files.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { bundle, word } from '../browser/filing-word.mjs';
import { calculateDocument } from '../lib/document-engine.mjs';
import {
  example,
  fromCalculation,
  importFiling,
  inspect,
  linkedSummary,
  metricDetails,
  recalculate,
} from '../lib/filing.mjs';
import { transition } from '../lib/filing-actions.mjs';
import { reviewPacket } from '../lib/filing-review.mjs';
import { validate } from '../review-service/guard.mjs';
import config from '../lib/config.json' with { type: 'json' };

// Independent decimal half-up references: China actual batches [tonnes, SEE], default tonnes,
// China weighted actual SEE, total embedded emissions, product SEE and default emissions %.
// E must use 431.70027 tCO₂e from the batches. Multiplying its rounded mean back by
// 217.252 t would give product SEE 1.65502 instead of 1.65503.
// prettier-ignore
const cases = [
  ['A', [[100, 1.2], [300, 2.4]], 0, '2.10000', '940.00000', '0.94000', '0.00'],
  ['B', [[100, 1.2], [300, 2.4]], 100, '2.10000', '1270.00000', '1.27000', '25.98'],
  ['C', [[100, 2.4], [300, 1.2]], 100, '1.50000', '1030.00000', '1.03000', '32.04'],
  ['D', [[200, 0], [200, 2.4]], 100, '1.20000', '910.00000', '0.91000', '36.26'],
  ['E', [[41.246, 1.23456], [135.003, 2.71828], [41.003, 0.33665]], 25.333, '1.98709', '582.56902', '1.65503', '14.35'],
  ['F', [[100, 1.2], [300, 2.4]], 100, '2.10000', '1470.00000', '1.47000', '22.45'],
];

const dir = process.env.CBAM_QA;
if (dir) mkdirSync(dir, { recursive: true });
const save = (name, data) => {
  if (dir) writeFileSync(join(dir, name), data);
};
const user = { role: 'local', name: '试算' };
const xml = (bytes) => strFromU8(unzipSync(bytes)['word/document.xml']);
const versions = [];
const demo = example();
const material = { cn: '76011010', country: 'China' };
function inputFor(key, batches, tonnes) {
  const purchasedPrecursors = batches.map(([quantity, see]) => ({ ...material, basis: 'actual', quantity, see }));
  if (tonnes) purchasedPrecursors.push({ ...material, basis: 'default', quantity: tonnes });
  if (key === 'F')
    purchasedPrecursors.push({ ...material, country: 'France', basis: 'actual', quantity: 50, see: 4 });
  return {
    country: 'China',
    year: 2026,
    quarter: 1,
    products: [
      {
        id: 'P',
        kind: 'forming',
        cn: '76071111',
        name: '精箔',
        production: key === 'E' ? 352 : 1000,
        exportQty: 0,
        precursors: [],
        purchasedPrecursors,
        fuels:
          key === 'E'
            ? [
                { type: 'fuel-33', quantity: 23.02 },
                { type: 'fuel-6', quantity: 1.03 },
                { type: 'fuel-8', quantity: 0.67 },
              ]
            : [{ type: 'fuel-6', ncv: 40, ef: 50, quantity: 50 }],
      },
    ],
  };
}
function fixture(key, input, result) {
  const full = fromCalculation(input, result, config);
  for (const k of ['registration', 'address', 'registry', 'siteAddress', 'locode', 'lat', 'lon', 'author', 'demo'])
    full[k] = demo[k];
  full.operator = '示例铝业 · ' + key + ' 组';
  full.facility = '精箔试验工厂';
  Object.assign(full.goods[0], { composition: '不适用', confirmed: '是' });
  for (const row of full.actuals) Object.assign(row, { period: full.period, basis: '默认报告期' });
  return full;
}
// Read the exported cells, not the values from the snapshot used to create them.
function tables(body) {
  return [...body.matchAll(/<w:tbl>(.*?)<\/w:tbl>/gs)].map(([, table]) =>
    [...table.matchAll(/<w:tr>(.*?)<\/w:tr>/gs)].map(([, row]) =>
      [...row.matchAll(/<w:tc>(.*?)<\/w:tc>/gs)].map(([, cell]) => cell.replace(/<[^>]+>/g, '')),
    ),
  );
}
function readWord(bytes, key, batches, mean, see, share) {
  const body = xml(bytes),
    all = tables(body);
  const product = Object.fromEntries(all.find((t) => t.some(([name]) => name === '默认值排放占比')));
  assert.equal(product.特定直接嵌入排放, see + ' tCO₂e/t');
  assert.equal(product.默认值排放占比, share + ' %');
  const rows = all.map((t) => Object.fromEntries(t)).filter((r) => r.原产国 && r.特定直接嵌入排放);
  const expected = batches.map(([q, r]) => ['China', q + ' t', r.toFixed(5) + ' tCO₂e/t']);
  if (key === 'F') expected.push(['France', '50 t', '4.00000 tCO₂e/t']);
  assert.deepEqual(
    rows.map((r) => [r.原产国, r.批次用量, r.特定直接嵌入排放]),
    expected,
  );
  const [weighted] = tables(body.split('实际值批次加权汇总')[1] || '');
  const emissions = { C: '600.00000', D: '480.00000', E: '431.70027' }[key] || '840.00000';
  const groups = [['工序 1', material.cn + 'China', key === 'E' ? '217.252' : '400', emissions, mean]];
  if (key === 'F') groups.push(['工序 1', material.cn + 'France', '50', '200.00000', '4.00000']);
  assert.deepEqual(weighted?.slice(1), groups);
  return [rows, weighted, product.特定直接嵌入排放, product.默认值排放占比];
}

for (const [key, batches, tonnes, mean, total, see, share] of cases) {
  const input = inputFor(key, batches, tonnes),
    result = calculateDocument(input, config);
  assert.equal(result.actual.embeddedProduction.toFixed(5), total);
  assert.equal(result.actual.see.toFixed(5), see);
  const full = fixture(key, input, result);
  const check = (data) => {
    assert.deepEqual([data.goods[0].direct, data.goods[0].share], [see, share], key);
    assert.deepEqual(
      data.actuals.filter((r) => r.country === 'China').map((r) => [r.process, +r.batchAmount, +r.direct]),
      batches.map(([q, r]) => ['工序 1', q, r]),
    );
    const issues = inspect(data, config);
    assert.deepEqual(
      issues.filter((x) => !x.warn),
      [],
    );
    validate(reviewPacket(data, issues).body);
  };
  check(full);
  assert.equal(metricDetails(full)[0].total, total);
  const imported = importFiling(full);
  check(imported);
  save(key + '.json', JSON.stringify(imported, null, 2));
  function stored(data, id) {
    const draft = transition(null, { id, action: '暂存', rev: 0, data }, user, config);
    check(draft.data);
    const v = transition(draft, { id, action: '生成', rev: draft.rev, data: draft.data }, user, config)
      .versions[0];
    check(v.data);
    return v;
  }
  const fv = stored(imported, 'batches-full-' + key);
  const sv = stored(linkedSummary(fv.data, null, 'batches-full-' + key), 'batches-summary-' + key);
  versions.push(fv, sv);
  const pair = [fv, sv].map((v, index) => {
    const bytes = word(v);
    save(key + (index ? '-summary' : '-full') + '.docx', bytes);
    return readWord(bytes, key, batches, mean, see, share);
  });
  assert.deepEqual(pair[0], pair[1]);
  const aggregate = {
    ...full,
    buy: [
      { ...full.buy[0], amount: key === 'E' ? 217.252 : 400 },
      ...full.buy.filter((r) => r.country !== 'China' || r.rateBasis === '默认值'),
    ],
  };
  check(recalculate(aggregate));
  assert.equal(metricDetails({ ...aggregate, actuals: [...full.actuals].reverse() })[0].total, total);
  if (key === 'B') {
    for (const patch of [
      { batchAmount: '' },
      { batchAmount: 0 },
      { batchAmount: 101 },
      { batchAmount: -1 },
      { direct: '' },
      { direct: -0.00001 },
      { country: '' },
      { country: 'France' },
    ]) {
      const bad = structuredClone(aggregate);
      Object.assign(bad.actuals[0], patch);
      const next = recalculate(bad);
      assert.deepEqual([next.goods[0].direct, next.goods[0].share], ['', '']);
      assert.throws(() => transition(null, { id: 'bad-batch', action: '生成', rev: 0, data: bad }, user, config));
    }
    const inferred = structuredClone(aggregate);
    for (const row of inferred.actuals) delete row.process;
    assert.equal(metricDetails(inferred)[0].total, total);
    assert.deepEqual(linkedSummary(inferred).actuals, full.actuals);
    assert.deepEqual(readWord(word({ ...fv, data: inferred }), key, batches, mean, see, share), pair[0]);
    const multiple = {
      ...aggregate,
      hasMultiple: '有',
      multiple: [{ cn: material.cn, details: '两批按用量加权', direct: mean }],
    };
    check(recalculate(multiple));
    const old = structuredClone(aggregate);
    for (const row of old.actuals) delete row.batchAmount;
    Object.assign(old.goods[0], { allocatedTotal: '5000', defaultTotal: '22' });
    assert.equal(recalculate(old).goods[0].direct, '');
    assert(inspect(old, config).some((x) => x.id === 'actuals-0-batchAmount' && !x.warn));
    const precision = structuredClone(aggregate);
    precision.actuals[0].direct = '1.123456';
    precision.actuals[1].direct = '1.234564';
    assert.equal(metricDetails(precision)[0].total, '912.71400');
    const updated = structuredClone(aggregate);
    updated.actuals[0].direct = 2.4;
    updated.actuals[1].direct = 1.2;
    const linked = linkedSummary(updated, sv.data, 'batches-full-' + key);
    assert.deepEqual([linked.goods[0].direct, linked.goods[0].share], ['1.03000', '32.04']);
    const mixed = structuredClone(linked);
    mixed.actuals[0].batchAmount = 120;
    mixed.actuals[1].batchAmount = 280;
    assert.throws(() => transition(null, { id: 'tampered', action: '生成', rev: 0, data: mixed }, user, config));
    // Identical CN and origin, different process. The second product has no default inputs.
    const parallel = structuredClone(aggregate);
    const second = '工序 2';
    parallel.processes.push({ ...parallel.processes[0], process: second });
    parallel.goods.push({ ...parallel.goods[0], process: second });
    parallel.sources.push({ ...parallel.sources[0], process: second });
    parallel.buy.push({ ...parallel.buy[0], process: second });
    parallel.actuals.push(...updated.actuals.map((r) => ({ ...r, process: second })));
    const expected = [
      ['1.27000', '25.98'],
      ['0.70000', '0.00'],
    ];
    for (const report of [recalculate(parallel), linkedSummary(parallel)])
      assert.deepEqual(
        report.goods.map((r) => [r.direct, r.share]),
        expected,
      );
  }
  console.log(key, mean, total, see, share + '%');
}
const archive = Object.values(unzipSync(bundle(versions).bytes));
assert.equal(archive.length, 12);
archive.forEach((b, i) => assert.equal(xml(b), xml(word(versions[i]))));
console.log('PASS 6 weighted cases, 12 Word exports + ZIP, grouped purchases, invalid batches and resync');
