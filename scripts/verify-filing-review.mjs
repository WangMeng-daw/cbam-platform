import { validate, reserve } from '../review-service/guard.mjs';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { example, inspect, summaryOf, importFiling, fresh, routes, types } from '../lib/filing.mjs';
import { reviewPacket, requestReview, parseReview, facts, endpoint, localSummary } from '../lib/filing-review.mjs';
import { transition } from '../lib/filing-actions.mjs';
import { bundle, word } from '../browser/filing-word.mjs';
import config from '../lib/config.json' with { type: 'json' };
const d = example(),
  packet = reviewPacket(d, inspect(d, config), { ...d, total: '121' });
assert.equal(packet.body.fields['goods-0-amount'][1], '1000');
assert.deepEqual(packet.body.changes, [{ id: 'main-0-total', from: '121', to: '112.2' }]);
assert.match(facts(d), /112\.20000/);
for (const type of types)
  for (const industry of Object.keys(routes)) {
    const empty = fresh(type, industry);
    const issues = inspect(empty, config);
    const review = reviewPacket(empty, issues);
    validate(review.body);
    assert(issues.every((i) => review.targets.has(i.id)));
  }
const sensitive = structuredClone(d);
sensitive.reviewSummary = '内部摘要';
sensitive.contact = 'secretcontact';
sensitive.goods[0].unit = 'SECRET UNIT';
sensitive.goods[0].cn = 'SECRET CN';
sensitive.processes[0].route = 'SECRET ROUTE';
sensitive.goods[0].share = 40;
sensitive.total = 'bad';
const p = reviewPacket(sensitive, inspect(sensitive, config), d);
assert.equal(p.hints[0].id, 'goods-0-share');
assert(p.body.checks.some((c) => c[0] === 'main-0-total'));
for (const val of [
  'SECRET',
  sensitive.contact,
  sensitive.reviewSummary,
  d.author,
  d.operator,
  d.registry,
  d.registration,
  d.address,
  d.siteAddress,
  d.facility,
  d.locode,
  d.lat,
  d.lon,
  d.formula,
  '挤压',
  '天然气',
])
  assert(!JSON.stringify(p.body).includes(val), val);
assert(!summaryOf(sensitive).reviewSummary);
assert(!importFiling(sensitive).reviewSummary);
const reply = {
  findings: [
    { id: 'fake', text: '无效' },
    { id: 'main-0-total', text: '核查总量' },
  ],
  summary: '按工艺汇总。',
  comparison: '总量变化',
};
const ai = parseReview(JSON.stringify(reply), packet);
assert.equal(ai.findings.length, 1);
assert.equal(ai.comparison, reply.comparison);
assert.equal(parseReview(JSON.stringify({ ...reply, summary: '总量 8888' }), p).summary, '');
const realFetch = global.fetch;
try {
  global.fetch = async (url, opts) => {
    assert.equal(url, endpoint);
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.credentials, 'omit');
    assert(!opts.headers.Authorization);
    assert.deepEqual(JSON.parse(opts.body), packet.body);
    return Response.json(ai);
  };
  assert.deepEqual(await requestReview(packet), ai);
  for (const error of ['ip', 'day']) {
    global.fetch = async () => Response.json({ error }, { status: 429 });
    await assert.rejects(requestReview(packet), error === 'ip' ? /10 分钟/ : /50 次/);
  }
  global.fetch = async () => Response.json({});
  await assert.rejects(requestReview(packet), /未返回/);
} finally {
  global.fetch = realFetch;
}
const xml = (bytes) => strFromU8(unzipSync(bytes)['word/document.xml']);
const versions = [];
assert.match(localSummary(d), /计算法/);
assert.match(localSummary(summaryOf(d)), /免费分配额/);
assert(!localSummary(summaryOf(d)).includes('计算法'));
assert(
  xml(word({ data: { ...d, reviewSummary: localSummary(d) }, time: new Date().toISOString() })).includes(
    localSummary(d),
  ),
);
for (const data of [d, summaryOf(d)]) {
  const req = { action: '生成', id: 'review-0001', rev: 0, data };
  const user = { role: 'local', name: 'test' };
  const first = transition(null, req, user, config);
  const next = transition(first, { ...req, rev: 1, data: { ...data, reviewSummary: ai.summary } }, user, config);
  const [one, two] = next.versions;
  assert(!xml(word(one)).includes('核算摘要'));
  assert(xml(word(two)).includes(facts(data)) && xml(word(two)).includes(ai.summary));
  assert(!xml(word(two)).includes('核查总量'));
  versions.push(two);
  assert.throws(() =>
    transition(first, { ...req, rev: 1, data: { ...data, total: -1, reviewSummary: ai.summary } }, user, config),
  );
}
const files = Object.values(unzipSync(bundle(versions).bytes));
assert.equal(files.length, 2);
for (const bytes of files) assert(xml(bytes).includes(ai.summary) && xml(bytes).includes('112.20000'));
console.log(
  'PASS review data, 14 templates, privacy, worker (mock), blocking errors, full and short Word, batch and history',
);

for (const input of [packet, p, reviewPacket(summaryOf(d))]) validate(input.body);
assert.throws(() => validate({ ...packet.body, model: 'custom' }));
const tampered = structuredClone(packet.body);
tampered.fields['main-0-total'][1] = 'Arbitrary text';
assert.throws(() => validate(tampered));
let state;
const now = Date.parse('2026-12-15T15:59:00Z');
for (let i = 0; i < 3; i++) state = reserve(state, 'A', now);
assert.equal(reserve(state, 'A', now + 90000).error, 'ip');
assert.equal(reserve(state, 'A', now + 600000).count, 1);
for (let i = 3; i < 50; i++) state = reserve(state, String(i), now);
assert.equal(state.count, 50);
assert.equal(reserve(state, 'B', now + 59999).error, 'day');
assert.equal(reserve(state, 'B', now + 60000).count, 1);
console.log('PASS server field restrictions, rolling 10 minutes, 50/day, UTC+8 reset');
