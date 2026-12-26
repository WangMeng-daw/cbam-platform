import DecimalBase from 'decimal.js-light';
import { embeddedAt, sourceWeights, weightedActual } from './precursor-weighting.mjs';
export { weightedActual };

const Decimal = DecimalBase.clone({ precision: 90, rounding: DecimalBase.ROUND_HALF_UP });
const n = (v) => new Decimal(String(v).trim());
const amount = (v) => String(v).length < 40 && /^(?:\d+\.?\d*|\.\d+)$/.test(String(v).trim());
const positive = (v) => amount(v) && n(v).gt(0);
const sum = (list, key) => list.reduce((subtotal, row) => subtotal.plus(n(row[key])), n(0));
const pending = (reason) => ({ reason });
const same = (a, b) => a.cn === b.cn && a.country === b.country;
// A purchase is one batch. Never substitute a different basis if its chosen rate is missing.
export function purchaseRates(d, row) {
  const defaults = (d.defaults || []).filter((x) => same(row, x));
  const actuals = (d.actuals || []).filter((x) => same(row, x) && (!x.process || x.process === row.process));
  const ambiguous = defaults.length > 0 && actuals.length > 0 && !row.rateBasis;
  const basis = row.rateBasis || (!ambiguous ? (defaults.length ? '默认值' : actuals.length ? '实际值' : '') : '');
  return {
    ambiguous,
    basis,
    refs: basis === '默认值' ? defaults : [],
    actuals: basis === '实际值' ? actuals : [],
  };
}
const unique = (list, key) =>
  list.length > 0 && list.every((x) => amount(x[key]) && n(x[key]).eq(n(list[0][key])));

const filled = (v) => v != null && String(v).trim() !== '';
// Q21 may be a single total or many inputs. Q23 supplies the weights, so
// row positions, sorting, and repeated quantities are never used as identifiers.
export function actualBatches(d) {
  const groups = new Map();
  const full = d.type === '完整报告';
  const purchases = (d.buy || []).filter((x) => x.rateBasis !== '默认值');
  for (const [index, row] of (d.actuals || []).entries()) {
    const { cn, country } = row;
    // Keep a batch that already has a weight in validation while its keys are being edited.
    if ((!cn || !country) && !filled(row.batchAmount)) continue;
    const candidates = new Set(purchases.filter((x) => same(x, row) && x.process).map((x) => x.process));
    const process =
      row.process ||
      (d.processes?.length === 1 ? d.processes[0].process : candidates.size === 1 ? [...candidates][0] : '');
    const key = JSON.stringify([process, cn, country]);
    if (!groups.has(key)) groups.set(key, { process, cn, country, rows: [], indexes: [] });
    const group = groups.get(key);
    group.rows.push(row);
    group.indexes.push(index);
  }
  const batches = [];
  for (const group of groups.values()) {
    const { process, cn, country, rows, indexes } = group;
    // A single legacy rate, or repeated identical rates, needs no allocation.
    const ambiguousProcess = !process && d.actuals.some((x) => same(x, group) && x.process);
    if (
      !ambiguousProcess &&
      !rows.some((x) => filled(x.batchAmount)) &&
      (rows.length === 1 || unique(rows, 'direct'))
    )
      continue;
    const problem = (key, message, i = 0) => ({ key, message, index: indexes[i] });
    const quantities = purchases.filter((x) => same(x, group) && x.process === process);
    const missing = rows.findIndex((x) => !positive(x.batchAmount));
    const invalid = rows.findIndex((x) => !amount(x.direct));
    const target =
      full && quantities.every((x) => amount(x.amount)) ? sum(quantities, 'amount').toFixed() : undefined;
    const totals = weightedActual(rows);
    const label = cn + '（' + country + '）';
    let issue;
    if (!cn || !country) issue = problem(!cn ? 'cn' : 'country', '请补齐实际值批次的 CN 编码和原产国。');
    else if (!process || !d.processes?.some((x) => x.process === process))
      issue = problem('process', label + ' 请为每批实际值选择使用工艺。');
    else if (missing >= 0) issue = problem('batchAmount', label + ' 请逐批填写大于零的用量。', missing);
    else if (invalid >= 0) issue = problem('direct', label + ' 请填写本批次的非负实际值。', invalid);
    else if (full && quantities.some((x) => !x.rateBasis && purchaseRates(d, x).ambiguous))
      issue = problem('batchAmount', label + ' 请在第 21 题区分实际值和默认值用量。');
    else if (full && (target == null || !n(target).gt(0)))
      issue = problem('batchAmount', label + ' 请在第 21 题填写对应工艺的实际值用量。');
    else if (full && !n(target).eq(totals.amount))
      issue = problem(
        'batchAmount',
        label + ' 批次合计 ' + totals.amount + ' t，与第 21 题该工艺实际值用量 ' + target + ' t 不符。',
      );
    batches.push({ ...group, ...totals, target, issue });
  }
  return batches;
}

// Only call on a fresh projection. The summary has no purchase ledger to
// infer a process from, so print and carry the same process on each batch.
export function assignBatchProcesses(d) {
  for (const group of actualBatches(d)) {
    if (group.process) for (const row of group.rows) row.process = group.process;
  }
}

export function batchSchedules(d, batches = actualBatches(d)) {
  const records = (d.actuals || []).map((x) => ({ ...x }));
  const invalid = new Set();
  for (const group of batches)
    for (const i of group.indexes) {
      records[i].process = group.process;
      if (group.issue) invalid.add(i);
    }
  return sourceWeights(records, {
    year: d.period,
    processOrder: d.processes.map((row) => row.process),
    indirect: d.goods.some((x) => x.annex === '否'),
    rules: d.multiple || [],
    invalid,
  });
}

// Operate on the visible projection only. Never derive a percentage from rounded SEE
// or read back a rounded upstream percentage when allocating default emissions.
export function productMetrics(d, batches = actualBatches(d), schedules = batchSchedules(d, batches)) {
  const full = d.type === '完整报告';
  if (!full && d.syncSource)
    return d.goods.map((_, i) => {
      const row = d.syncSource.goods[i];
      if (!row || !amount(row.direct) || !amount(row.share))
        return pending('请先在完整报告补齐核算数据，再同步简明报告。');
      return { linked: true, direct: n(row.direct).toFixed(5), share: n(row.share).toFixed(2) };
    });
  const goods = d.goods,
    processes = d.processes;
  const processOf = (g) => g.process || (processes.length === 1 ? processes[0].process : '');
  const cache = new Map(),
    active = new Set();
  function result(g, total, defaults, detail = {}) {
    const ratio = total.eq(0) ? n(0) : defaults.div(total).times(100);
    const share = ratio.toFixed(2);
    return {
      ...detail,
      total: total.toFixed(5),
      defaults: defaults.toFixed(5),
      direct: total.div(n(g.amount)).toFixed(5),
      share,
      quality: defaults.eq(0) ? '监测确定' : defaults.eq(total) ? '默认值' : '混合',
    };
  }
  function split(g, reason) {
    const { allocatedTotal, defaultTotal } = g;
    const detail = { split: true, note: reason };
    if (!amount(allocatedTotal) || !amount(defaultTotal))
      return { ...detail, reason: reason + ' 请补充本产品分摊后的排放总量和其中采用默认值的排放量。' };
    if (n(defaultTotal).gt(n(allocatedTotal)))
      return { ...detail, reason: '采用默认值的排放量不能超过本产品嵌入排放总量。' };
    return result(g, n(allocatedTotal).toDecimalPlaces(5), n(defaultTotal).toDecimalPlaces(5), detail);
  }
  function compute(g) {
    if (!positive(g.amount)) return pending('请先填写大于零的本工艺产量。');
    const p = processOf(g);
    const lines = processes.filter((x) => x.process === p);
    if (!p || lines.length !== 1) return pending('请为产品选择对应的生产工艺。');
    if (goods.some((x) => !processOf(x))) return pending('请为各产品指定生产工艺，以区分排放归属。');
    const invalidBatch = batches.find(
      (x) =>
        x.issue &&
        (!x.process ||
          x.process === p ||
          d.actuals?.some((r) => r.cn === x.cn && r.process === p && (r.sourceFacility || r.period !== d.period))),
    );
    if (invalidBatch) return pending(invalidBatch.issue.message);
    const issue = schedules.issues.find((x) =>
      d.actuals.some((row) => row.cn === x.cn && (!row.process || row.process === p)),
    );
    if (issue) return pending(issue.message);
    if (goods.filter((x) => processOf(x) === p).length !== 1)
      return split(g, '同一工艺涉及多个产品，无法从工艺合计区分各产品的归属。');
    if (!full) {
      if (['defaults', 'actuals', 'periods', 'multiple'].some((k) => d[k]?.length) || g.allocatedTotal != null)
        return split(g, '独立简明报告缺少前体投入明细，可在第一步从完整报告同步。');
      if (!amount(lines[0].direct)) return pending('请在第 3 题填写本工艺直接排放。');
      return result(g, n(lines[0].direct), n(0), { processTotal: n(lines[0].direct).toFixed(5) });
    }
    const sources = d.sources.filter((x) => x.process === p);
    if (!sources.length || sources.some((r) => !amount(r.allocated)) || d.sources.some((x) => !x.process))
      return pending('请在第 16、30 题补齐排放源的生产工艺及归属直接排放。');
    const processTotal = sum(sources, 'allocated').toDecimalPlaces(5);
    let upstream = n(schedules.adjustments.get(p) || 0),
      defaults = n(0);
    if (d.buy.some((x) => !x.process) || d.own?.some((x) => !x.process))
      return pending('请为第 19、21 题各行前体选择使用工艺。');
    if ((positive(d.purchasedTotal) || d.defaults?.length || d.actuals?.length) && !d.buy.length)
      return pending('请在第 21 题补充分工艺外购前体用量。');
    const counted = new Set();
    for (const r of d.buy.filter((x) => x.process === p)) {
      if (!amount(r.amount) || !r.cn || !r.country) return pending('请补齐第 21 题的 CN 编码、原产国及投入量。');
      if (n(r.amount).eq(0)) continue;
      const batch = batches.find((x) => x.process === p && same(x, r));
      if (
        !batch &&
        [...(d.periods || []), ...(d.multiple || [])].some((x) => x.cn === r.cn && x.weightQty == null)
      )
        return split(g, '前体 ' + r.cn + ' 存在跨期或多来源加权，需使用实际分摊结果。');
      const { refs, actuals, ambiguous, basis } = purchaseRates(d, r);
      if (ambiguous)
        return pending(
          '第 21 题的 ' + r.cn + '（' + r.country + '）同时有默认值和实际值，请按用量分行并逐行选择取值方式。',
        );
      if (!refs.length && !actuals.length) {
        const section = basis === '默认值' ? '22' : basis === '实际值' ? '23' : '22 或 23';
        return pending('请在第 ' + section + ' 题补充 ' + r.cn + '（' + r.country + '）的前体排放数据。');
      }
      if (batch && basis === '实际值') {
        if (!counted.has(batch)) upstream = upstream.plus(n(batch.emissions));
        counted.add(batch);
        continue;
      }
      if (actuals.length > 1 && !unique(actuals, 'direct'))
        return pending('请在第 23 题为前体 ' + r.cn + ' 的各批次指定生产工艺和用量。');
      if (refs.length > 1 && !unique(refs, 'value'))
        return split(g, '前体 ' + r.cn + ' 有多组默认值，需按实际使用情况分摊。');
      const rate = refs.length ? refs[0].value : actuals[0].direct;
      if (!amount(rate))
        return pending('请在第 ' + (refs.length ? 22 : 23) + ' 题补齐前体 ' + r.cn + ' 的单位排放值。');
      const embedded = refs.length ? n(rate).times(n(r.amount)).toDecimalPlaces(5) : embeddedAt(r.amount, rate);
      upstream = upstream.plus(embedded);
      if (refs.length) defaults = defaults.plus(embedded);
    }
    for (const r of (d.own || []).filter((x) => x.process === p)) {
      if (!amount(r.amount) || !r.cn) return pending('请补齐第 19 题的自产前体编码和用量。');
      if (n(r.amount).eq(0)) continue;
      const parents = goods.filter((x) => x.cn === r.cn && x !== g);
      const explicit = amount(r.assigned);
      if (parents.length !== 1) {
        if (!parents.length && explicit && !d.defaults?.length) {
          upstream = upstream.plus(n(r.assigned));
          continue;
        }
        return split(g, '第 19 题的自产前体无法唯一匹配上游产品。');
      }
      const parent = parents[0],
        prior = visit(parent);
      if (!prior.total)
        return pending('请先核对第 19 题自产前体 ' + r.cn + ' 的上游排放。' + (prior.reason || ''));
      const subtotal = n(prior.total);
      const assigned = explicit
        ? n(r.assigned)
        : subtotal.times(n(r.amount)).div(n(parent.amount)).toDecimalPlaces(5);
      if (subtotal.eq(0) && assigned.gt(0)) return pending('第 19 题分摊排放与上游零排放不一致。');
      upstream = upstream.plus(assigned);
      if (subtotal.gt(0))
        defaults = defaults.plus(assigned.times(n(prior.defaults)).div(subtotal).toDecimalPlaces(5));
    }
    return result(g, processTotal.plus(upstream), defaults, {
      processTotal: processTotal.toFixed(5),
      upstream: upstream.toFixed(5),
      adjustment: schedules.adjustments.get(p),
    });
  }
  function visit(g) {
    if (cache.has(g)) return cache.get(g);
    if (active.has(g)) return pending('自产前体存在循环引用。');
    active.add(g);
    const out = compute(g);
    active.delete(g);
    cache.set(g, out);
    return out;
  }
  return goods.map(visit);
}
