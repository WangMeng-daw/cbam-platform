// Compare the calculation engine, editable forms, stored snapshots and both Word exports.
// Reference pairs were independently calculated using decimal half-up arithmetic.
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { calculateDocument } from '../lib/document-engine.mjs';
import {
  example,
  fromCalculation,
  inspect,
  recalculate,
  linkedSummary,
  importFiling,
  metricDetails,
} from '../lib/filing.mjs';
import { transition } from '../lib/filing-actions.mjs';
import { reviewPacket } from '../lib/filing-review.mjs';
import { validate } from '../review-service/guard.mjs';
import { word, bundle } from '../browser/filing-word.mjs';
import config from '../lib/config.json' with { type: 'json' };
const cases = [
  // case, output, process tCO2e, tonnes default, tonnes actual, actual SEE, expected SEE and %.
  ['A', 1000, 100, 200, 300, 1.2, '1.12000', '58.93'],
  ['B', 1000, 100, 300, 200, 1.2, '1.33000', '74.44'],
  ['C', 352, 67.26985, 100, 164, 1.23456, '1.70380', '55.02'],
  ['D', 100, 0, 50, 50, 3.3, '3.30000', '50.00'],
  ['E', 1000, 100, 0, 500, 1.2, '0.70000', '0.00'],
  ['F', 1000, 100, 500, 0, 1.2, '1.75000', '94.29'],
  ['G', 1000, 100, 200, 300, 1.2, '1.12000', '58.93'],
  ['H', 777.7, 13.57924, 25.333, 41.246, 2.71828, '0.26912', '39.94'],
];
const dir = process.env.CBAM_QA;
if (dir) mkdirSync(dir, { recursive: true });
const save = (name, data) => {
  if (dir) writeFileSync(join(dir, name), data);
};
const user = { role: 'local', name: '试算' };
const xml = (buf) => strFromU8(unzipSync(buf)['word/document.xml']);
const exampleFields = example();
const versions = [];
for (const [key, production, own, qDefault, qActual, rate, see, share] of cases) {
  const purchasedPrecursors = [
    { cn: '76011010', country: 'China', quantity: qDefault, basis: 'default' },
    { cn: '76011010', country: key === 'G' ? 'France' : 'China', quantity: qActual, basis: 'actual', see: rate },
  ].filter((r) => r.quantity > 0);
  if (key === 'B' || key === 'H') purchasedPrecursors.reverse();
  const input = {
    country: 'China',
    year: 2026,
    quarter: 1,
    products: [
      {
        id: 'P',
        kind: 'forming',
        cn: '76071111',
        name: '精箔',
        production,
        exportQty: 0,
        precursors: [],
        purchasedPrecursors,
        fuels:
          key === 'C'
            ? [
                { type: 'fuel-33', quantity: 23.02 },
                { type: 'fuel-6', quantity: 1.03 },
                { type: 'fuel-8', quantity: 0.67 },
              ]
            : [{ type: 'fuel-6', ncv: 40, ef: 50, quantity: own / 2 }],
      },
    ],
  };
  const src = calculateDocument(input, config);
  assert.equal(src.actual.direct, own);
  assert.equal(src.actual.see.toFixed(5), see);
  const full = fromCalculation(input, src, config);
  const check = (data) => assert.deepEqual([data.goods[0].direct, data.goods[0].share], [see, share], key);
  check(full);
  for (const attr of [
    'registration',
    'address',
    'registry',
    'siteAddress',
    'locode',
    'lat',
    'lon',
    'author',
    'demo',
  ])
    full[attr] = exampleFields[attr];
  full.operator = '示例铝业 · ' + key + ' 组';
  full.facility = '精箔试验工厂';
  full.goods[0].composition = '不适用';
  full.goods[0].confirmed = '是';
  for (const r of full.actuals || []) Object.assign(r, { period: full.period, basis: '默认报告期' });
  const clean = (report) => {
    check(report);
    assert.deepEqual(
      inspect(report, config).filter((x) => !x.warn),
      [],
    );
    validate(reviewPacket(report, inspect(report, config)).body);
  };
  const imported = importFiling(full);
  clean(imported);
  save(key + '.json', JSON.stringify(imported, null, 2));
  const stored = (data, id) => {
    const draft = transition(null, { id, action: '暂存', data, rev: 0 }, user, config);
    clean(draft.data);
    const version = transition(draft, { id, action: '生成', data: draft.data, rev: draft.rev }, user, config)
      .versions[0];
    clean(version.data);
    return version;
  };
  const fv = stored(imported, 'mixed-full-' + key);
  const brief = linkedSummary(fv.data, null, 'mixed-full-' + key);
  const sv = stored(brief, 'mixed-brief-' + key);
  versions.push(fv, sv);
  for (const [label, v] of [
    ['full', fv],
    ['summary', sv],
  ]) {
    const bytes = word(v),
      body = xml(bytes);
    const product = body
      .split('<w:tbl>')
      .find((t) => t.includes('默认值排放占比'))
      ?.split('</w:tbl>')[0];
    assert(product?.includes(see + ' tCO₂e/t') && product.includes(share + ' %'), key + ' ' + label);
    if (label === 'full') {
      const buy = body.split('21 · 分工艺外购前体')[1].split('</w:tbl>')[0];
      assert(buy.includes('前体取值方式'));
      for (const row of full.buy) assert(buy.includes(row.rateBasis));
    }
    save(key + '-' + label + '.docx', bytes);
  }
  const detail = metricDetails(full)[0];
  console.log(key, detail.total, detail.defaults, see, share + '%');
  if (key === 'A') {
    const wrong = structuredClone(full);
    delete wrong.buy[0].rateBasis;
    const missing = recalculate(wrong);
    assert.equal(missing.goods[0].direct, '');
    assert(inspect(missing, config).some((x) => x.id === 'buy-0-rateBasis' && !x.warn));
    assert.throws(() => transition(null, { id: 'wrong-ref', action: '生成', data: wrong, rev: 0 }, user, config));
    for (const flag of ['hasDefaults', 'hasActuals']) {
      const off = recalculate({ ...full, [flag]: '无' });
      assert.equal(off.goods[0].share, '');
      assert.equal(off.goods[0].direct, '');
    }
    check(recalculate({ ...full, buy: [...full.buy].reverse() }));
    const extra = recalculate({
      ...full,
      buy: [{ ...full.buy[0], amount: 100 }, { ...full.buy[0], amount: 100 }, full.buy[1]],
    });
    check(extra);
  }
  if (key === 'G' || key === 'E' || key === 'F')
    check(recalculate({ ...full, buy: full.buy.map((r) => ({ ...r, rateBasis: undefined })) }));
}
const batch = Object.values(unzipSync(bundle(versions).bytes));
assert.equal(batch.length, 16);
batch.forEach((b, i) => assert.equal(xml(b), xml(word(versions[i]))));
console.log(
  'PASS 8 cases, 16 Word documents + batch, including same origin and CN, equal rates, ambiguity and disabled rates',
);
