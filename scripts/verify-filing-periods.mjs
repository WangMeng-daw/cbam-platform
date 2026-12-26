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
  logic,
  metricDetails,
  recalculate,
} from '../lib/filing.mjs';
import { transition } from '../lib/filing-actions.mjs';
import { reviewPacket } from '../lib/filing-review.mjs';
import { validate } from '../review-service/guard.mjs';
import config from '../lib/config.json' with { type: 'json' };

// Reference values calculated independently with decimal half-up arithmetic.
// Case, [t, actual SEE, installation, period, optional country], default t,
// cross-period SEE per installation, multi-installation SEE, embedded total, product SEE, default %.
// E detects multiplying a rounded average back by tonnes. F has two overlapping periods at each site.
// prettier-ignore
const cases = [
  ['A', [[120, 1.5, '甲厂', 2025], [280, 2.5, '甲厂', 2026]], 0, ['2.20000'], [], '980.00000', '0.98000', '0.00'],
  ['B', [[300, 1.5, '甲厂', 2026], [100, 2.5, '乙厂', 2026]], 0, [], ['1.75000'], '800.00000', '0.80000', '0.00'],
  ['C', [[120, 1.5, '甲厂', 2025], [280, 2.5, '甲厂', 2026], [100, 1.1, '乙厂', 2026]], 100, ['2.20000'], ['1.98000'], '1420.00000', '1.42000', '23.24'],
  ['D', [[100, 3, '甲厂', 2026], [300, 1, '丙厂', 2026, 'France']], 0, [], ['1.50000'], '700.00000', '0.70000', '0.00'],
  ['E', [[41.246, 1.23456, '甲厂', 2025], [135.003, 2.71828, '甲厂', 2026], [41.003, 0.33665, '乙厂', 2026]], 25.333, ['2.37106'], ['1.98709'], '582.56902', '1.65503', '14.35'],
  ['F', [[100, 0, '甲厂', 2025], [200, 2, '甲厂', 2026], [150, 4, '乙厂', 2025], [50, 2, '乙厂', 2026]], 50, ['1.33333', '3.50000'], ['2.20000'], '1365.00000', '1.36500', '12.09'],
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
  const purchasedPrecursors = batches.map(([quantity, see, sourceFacility, period, country = 'China']) => ({
    ...material,
    basis: 'actual',
    country,
    quantity,
    see,
    period: String(period),
    sourceFacility,
  }));
  if (tonnes) purchasedPrecursors.push({ ...material, basis: 'default', quantity: tonnes });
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
  // Q28 carries the anonymous operator metadata. The measured batches
  // themselves pass through the calculation engine without any corrections.
  const origins = new Map();
  for (const { cn, sourceFacility: facility, period } of full.actuals) {
    origins.set(JSON.stringify([cn, facility, period]), {
      cn,
      facility,
      period,
      operator: '试验运营商' + facility[0],
    });
  }
  full.hasOrigins = '有';
  full.origins = [...origins.values()];
  for (const product of full.goods) Object.assign(product, { composition: '不适用', confirmed: '是' });
  return full;
}

// Independent denominators and numerators for the six exported fixtures.
// The same displayed 2.20000 belongs to different pools in Q24 and Q25.
const scheduleTotals = {
  periods: {
    '2.20000': ['400', '880.00000'],
    2.37106: ['176.249', '417.89661'],
    1.33333: ['300', '400.00000'],
    '3.50000': ['200', '700.00000'],
  },
  multiple: {
    '1.75000': ['400', '700.00000'],
    '1.98000': ['500', '990.00000'],
    '1.50000': ['400', '600.00000'],
    1.98709: ['217.252', '431.70027'],
    '2.20000': ['500', '1100.00000'],
  },
};
const expectedOrigins = (batches) =>
  [
    ...new Set(batches.map(([, , site, year]) => [material.cn, site, year, '试验运营商' + site[0]].join('/'))),
  ].sort();
function checkReport(data, sample) {
  const [key, batches, , periods, multiple, , see, share] = sample;
  assert.deepEqual([data.goods[0].direct, data.goods[0].share], [see, share], key);
  assert.deepEqual(
    data.actuals.map((r) => [+r.batchAmount, +r.direct, r.sourceFacility, +r.period, r.country, +r.year]),
    batches.map(([q, v, facility, period, country = 'China']) => [q, v, facility, period, country, 2026]),
  );
  for (const row of data.actuals) if (+row.period !== 2026) assert.equal(row.basis, '实际生产时间');
  assert.deepEqual(
    data.origins.map((x) => [x.cn, x.facility, x.period, x.operator].join('/')).sort(),
    expectedOrigins(batches),
  );
  for (const [k, expected] of [
    ['periods', periods],
    ['multiple', multiple],
  ]) {
    const rows = data[k] || [];
    assert.deepEqual(rows.map((r) => r.direct).sort(), [...expected].sort(), key + ' ' + k);
    for (const r of rows) {
      assert.equal(r.cn, material.cn);
      assert.deepEqual([r.weightQty, r.weightEmissions], scheduleTotals[k][r.direct]);
      assert(r.details);
      assert.equal(r.indirect, undefined);
      if (k === 'periods') {
        assert(r.details.includes('2025') && r.details.includes('2026'));
        assert(r.details.includes(key === 'F' && r.direct === '3.50000' ? '乙厂' : '甲厂'));
      } else for (const batch of batches) assert(r.details.includes(batch[2]));
    }
  }
  const issues = inspect(data, config);
  assert.deepEqual(
    issues.filter((x) => !x.warn),
    [],
  );
  const packet = reviewPacket(data, issues).body;
  validate(packet);
  assert.doesNotMatch(JSON.stringify(packet), /甲厂|乙厂|丙厂|试验运营商/);
}

// Bind each XML table to its own heading. A repeated SEE in a different section
// must not make a missing, stale or swapped Q24/25 appear correct.
function readFields(bytes, short) {
  const plain = (s) => s.replace(/<[^>]+>/g, '');
  const fields = [];
  let heading = '';
  for (const [block] of xml(bytes).matchAll(/<w:p>.*?<\/w:p>|<w:tbl>.*?<\/w:tbl>/gs)) {
    if (block.startsWith('<w:p>')) {
      heading = plain(block);
      continue;
    }
    const cells = [...block.matchAll(/<w:tr>(.*?)<\/w:tr>/gs)].map(([, row]) =>
      [...row.matchAll(/<w:tc>(.*?)<\/w:tc>/gs)].map(([, cell]) => plain(cell)),
    );
    if (cells.every((r) => r.length === 2)) fields.push({ heading, row: Object.fromEntries(cells) });
  }
  const products = fields
    .filter(({ row }) => row.默认值排放占比)
    .map(({ row }) => [row.特定直接嵌入排放, row.默认值排放占比]);
  const section = (n) =>
    fields
      .filter(({ heading, row }) => heading.startsWith((short ? n - 10 : n) + ' · ') && row.特定直接嵌入排放)
      .map((x) => x.row);
  const origins = fields
    .filter(({ heading, row }) => heading.startsWith((short ? '16' : '28') + ' · ') && row.来源设施)
    .map((x) => x.row);
  return { products, section, origins };
}
function readWord(bytes, sample, short) {
  const [, batches, , periods, multiple, , see, share] = sample;
  const { products, section, origins } = readFields(bytes, short);
  assert.deepEqual(
    origins.map((r) => [r['CN 编码'], r.来源设施, r.适用报告期, r.运营商].join('/')).sort(),
    expectedOrigins(batches),
  );
  assert.deepEqual(products, [[see + ' tCO₂e/t', share + ' %']]);
  const lines = section(23);
  assert.equal(lines.length, batches.length);
  for (const [i, [q, rate, site, year, country = 'China']] of batches.entries()) {
    const row = lines[i];
    assert(Object.values(row).includes(site));
    assert.deepEqual(
      [row['CN 编码'], row.原产国, row.前体报告期, row.使用年份, row.批次用量, row.特定直接嵌入排放],
      [material.cn, country, String(year), '2026', q + ' t', rate.toFixed(5) + ' tCO₂e/t'],
    );
  }
  for (const [n, values] of [
    [24, periods],
    [25, multiple],
  ]) {
    const rows = section(n);
    assert.deepEqual(rows.map((row) => row.特定直接嵌入排放).sort(), values.map((x) => x + ' tCO₂e/t').sort());
    for (const row of rows) {
      assert.equal(row['CN 编码'], material.cn);
      const [quantity, emissions] =
        scheduleTotals[n === 24 ? 'periods' : 'multiple'][row.特定直接嵌入排放.split(' ')[0]];
      assert.deepEqual([row.加权用量合计, row.直接排放合计], [quantity + ' t', emissions + ' tCO₂e']);
      const description = Object.values(row).join(' ');
      const sites =
        n === 24 ? [row.特定直接嵌入排放.startsWith('3.50000') ? '乙厂' : '甲厂'] : batches.map((x) => x[2]);
      for (const name of sites) assert(description.includes(name));
    }
  }
  return [products, lines, section(24), section(25), origins];
}

function generate(data, id) {
  return transition(null, { action: '生成', rev: 0, id, data }, user, config).versions[0];
}

for (const sample of cases) {
  const [key, batches, tonnes, periods, multiple, total, see, share] = sample;
  const input = inputFor(key, batches, tonnes);
  const result = calculateDocument(input, config);
  assert.equal(result.actual.embeddedProduction.toFixed(5), total);
  assert.equal(result.actual.see.toFixed(5), see);
  const full = fixture(key, input, result);
  checkReport(full, sample);
  assert.equal(metricDetails(full)[0].total, total);
  const imported = importFiling(full);
  checkReport(imported, sample);
  save(key + '.json', JSON.stringify(imported, null, 2));
  const stored = (data, id) => {
    const draft = transition(null, { id, action: '暂存', rev: 0, data }, user, config);
    checkReport(draft.data, sample);
    const v = transition(draft, { id, action: '生成', rev: draft.rev, data: draft.data }, user, config)
      .versions[0];
    checkReport(v.data, sample);
    return v;
  };
  const id = 'periods-full-' + key;
  const fv = stored(imported, id);
  const sv = stored(linkedSummary(fv.data, null, id), 'periods-short-' + key);
  versions.push(fv, sv);
  for (const k of ['periods', 'multiple', 'origins']) assert.deepEqual(fv.data[k] || [], sv.data[k] || []);
  const pair = [fv, sv].map((v, i) => {
    const bytes = word(v);
    save(key + (i ? '-summary' : '-full') + '.docx', bytes);
    return readWord(bytes, sample, !!i);
  });
  assert.deepEqual(pair[0], pair[1]);
  checkReport(recalculate({ ...full, actuals: [...full.actuals].reverse() }), [
    key,
    [...batches].reverse(),
    ...sample.slice(2),
  ]);
  console.log(key, periods.join('/') || '-', multiple.join('/') || '-', see, share + '%');
}
const archive = Object.values(unzipSync(bundle(versions).bytes));
assert.equal(archive.length, 12);
archive.forEach((b, i) => assert.equal(xml(b), xml(word(versions[i]))));

const [fullC, briefC] = versions.slice(4, 6).map((x) => x.data);
for (const patch of [
  { sourceFacility: '' },
  { period: '' },
  { period: '2027' },
  { batchAmount: 0 },
  { batchAmount: 121 },
  { direct: '' },
]) {
  const bad = structuredClone(fullC);
  Object.assign(bad.actuals[0], patch);
  assert.throws(() => generate(bad, 'invalid-source'), JSON.stringify(patch));
}
for (const k of ['periods', 'multiple']) {
  const changed = structuredClone(briefC);
  changed[k][0].direct = '99.00000';
  assert.throws(() => generate(changed, 'invalid-summary'));
  const stale = structuredClone(fullC);
  stale[k][0].direct = '99.00000';
  assert.equal(recalculate(stale)[k][0].direct, fullC[k][0].direct);
}
const update = structuredClone(fullC);
update.actuals[0].direct = 2;
const refreshed = linkedSummary(update, briefC, 'periods-full-C');
assert.deepEqual(
  [refreshed.periods[0].direct, refreshed.multiple[0].direct, refreshed.goods[0].direct, refreshed.goods[0].share],
  ['2.35000', '2.10000', '1.48000', '22.30'],
);
assert.equal(briefC.periods[0].direct, '2.20000');
update.actuals[0].period = '2026';
const noPeriods = recalculate(update);
assert.equal(noPeriods.periods?.length || 0, 0);
assert.equal(noPeriods.multiple[0].direct, '2.10000');
update.actuals[2].sourceFacility = '甲厂';
assert.equal(recalculate(update).multiple?.length || 0, 0);

// Separately check the optional indirect fields without changing the aluminium fixtures.
const indirect = structuredClone(fullC);
Object.assign(indirect.goods[0], {
  annex: '否',
  indirect: 0.00875,
  realShare: 20,
  defaultShare: 80,
  verified: '是',
});
indirect.indirect = '8.75';
indirect.sources[0].indirect = '8.75';
indirect.formula = '【自动】' + logic(indirect);
indirect.actuals.forEach((row, i) => {
  row.indirect = [0.5, 0.1, 1][i];
});
for (const report of [recalculate(indirect), linkedSummary(indirect)]) {
  assert.deepEqual([report.periods[0].indirect, report.multiple[0].indirect], ['0.22000', '0.37600']);
  const body = xml(word(generate(report, 'periods-indirect')));
  for (const v of ['0.22000', '0.37600']) assert(body.includes(v + ' tCO₂e/t'));
}

// Both products have 100 tCO2e attributed to their respective processes and
// 1,000 t output. Check the pooled default and explicit site selection separately.
function checkScope(report, rates, outputs, periods) {
  const scoped = rates.length > 1;
  const rows = report.multiple;
  assert.deepEqual(
    rows.map((x) => x.direct),
    rates,
  );
  assert.deepEqual(
    report.goods.map((x) => [x.direct, x.share]),
    outputs,
  );
  assert.deepEqual(
    (report.periods || []).map((x) => x.direct),
    periods,
  );
  const pair = [report, linkedSummary(report)].map((data, i) => {
    const version = generate(data, 'process-scope-' + i);
    assert.deepEqual(version.data.multiple, rows);
    const { products, section } = readFields(word(version), !!i);
    assert.deepEqual(
      products,
      outputs.map(([v, pct]) => [v + ' tCO₂e/t', pct + ' %']),
    );
    assert.deepEqual(
      section(24).map((x) => x.特定直接嵌入排放),
      periods.map((x) => x + ' tCO₂e/t'),
    );
    const sources = section(25);
    assert.deepEqual(
      sources.map((x) => x.特定直接嵌入排放),
      rates.map((x) => x + ' tCO₂e/t'),
    );
    for (const [j, r] of sources.entries()) {
      assert.equal(r.来源范围, scoped ? '指定设施或子集' : '全部来源设施');
      if (scoped) {
        assert.equal(r.生产工艺, report.processes[j].process);
        assert.equal(r.设施选用依据, 'TEST-' + (j + 1));
      }
    }
    return sources;
  });
  assert.deepEqual(pair[0], pair[1]);
}
// prettier-ignore
const processes=[
  {key:'M1', first:[[100,1,'甲厂',2026]], defaults:0,second:[[300,3,'乙厂',2026]],periods:[],
   pooled:[['2.50000'],[['0.35000','0.00'],['0.85000','0.00']]],
   scoped:[['1.00000','3.00000'],[['0.20000','0.00'],['1.00000','0.00']]]},
  {key:'M2', first:cases[2][1],defaults:100,second:[[300,3.5,'丙厂',2026,'France'],[200,1.8,'丁厂',2026]],periods:['2.20000'],
   pooled:[['2.40000'],[['1.63000','20.25'],['1.30000','0.00']]],
   scoped:[['1.98000','2.82000'],[['1.42000','23.24'],['1.51000','0.00']]]},
];
for (const { key, first, defaults, second, periods, pooled, scoped } of processes) {
  const input = inputFor(key, first, defaults);
  input.products.push({ ...inputFor(key, second, 0).products[0], id: 'S', name: '型材', cn: '76041090' });
  const result = calculateDocument(input, config);
  assert.deepEqual(
    result.products.map((p) => p.see.toFixed(5)),
    pooled[1].map(([see]) => see),
  );
  const full = fixture(key, input, result);
  checkScope(full, ...pooled, periods);
  full.multiple[0].scope = '指定设施或子集';
  const selected = recalculate(full);
  assert.throws(() => generate(selected, 'missing-evidence'));
  selected.multiple.forEach((r, i) => {
    r.evidence = 'TEST-' + (i + 1);
  });
  checkScope(recalculate(selected), ...scoped, periods);
  const paused = structuredClone(selected);
  paused.actuals[0].direct = '';
  const incomplete = recalculate(paused);
  assert(incomplete.multiple.every((r) => r.direct === '' && r.scope === '指定设施或子集'));
  incomplete.actuals[0].direct = selected.actuals[0].direct;
  assert.deepEqual(recalculate(incomplete).multiple, selected.multiple);
  console.log(key, 'pooled', pooled[0], 'scoped', scoped[0]);
}
// Exactly one last-place unit remains. The calculator and report must grant it
// to the same process even if their internal IDs sort in a different order.
const tie = inputFor('T', [[0.5, 1, '甲厂', 2026]], 0);
tie.products.push({
  ...inputFor('T', [[0.5, 1.00002, '乙厂', 2026]], 0).products[0],
  name: '型材',
  cn: '76041090',
});
tie.products.forEach((p, i) => Object.assign(p, { id: i ? 'A' : 'Z', production: 1, fuels: [] }));
const tieResult = calculateDocument(tie, config);
const tieFull = fixture('T', tie, tieResult);
const expected = ['0.50001', '0.50000'];
assert.deepEqual(
  tieResult.products.map((p) => p.see.toFixed(5)),
  expected,
);
assert.equal(tieFull.multiple[0].weightEmissions, '1.00001');
assert.deepEqual(
  tieFull.goods.map((g) => g.direct),
  expected,
);
assert.deepEqual(
  linkedSummary(tieFull).goods.map((g) => g.direct),
  expected,
);
assert.deepEqual(
  recalculate({ ...tieFull, actuals: [...tieFull.actuals].reverse() }).goods.map((g) => g.direct),
  expected,
);
console.log(
  'PASS 6 period/installation cases, 12 Word exports, ZIP, edits, validation, indirect fields, 2 two-process cases with both methods and exact allocation',
);
