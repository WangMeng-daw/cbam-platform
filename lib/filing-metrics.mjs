import DecimalBase from 'decimal.js-light';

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
  const actuals = (d.actuals || []).filter((x) => same(row, x));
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

// Operate on the visible projection only. Never derive a percentage from rounded SEE
// or read back a rounded upstream percentage when allocating default emissions.
export function productMetrics(d) {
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
    let upstream = n(0),
      defaults = n(0);
    if (d.buy.some((x) => !x.process) || d.own?.some((x) => !x.process))
      return pending('请为第 19、21 题各行前体选择使用工艺。');
    if ((positive(d.purchasedTotal) || d.defaults?.length || d.actuals?.length) && !d.buy.length)
      return pending('请在第 21 题补充分工艺外购前体用量。');
    for (const r of d.buy.filter((x) => x.process === p)) {
      if (!amount(r.amount) || !r.cn || !r.country) return pending('请补齐第 21 题的 CN 编码、原产国及投入量。');
      if (n(r.amount).eq(0)) continue;
      if ([...(d.periods || []), ...(d.multiple || [])].some((x) => x.cn === r.cn))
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
      if ((refs.length > 1 && !unique(refs, 'value')) || (actuals.length > 1 && !unique(actuals, 'direct')))
        return split(g, '前体 ' + r.cn + ' 有多组排放数据，需按实际使用情况分摊。');
      const rate = refs.length ? refs[0].value : actuals[0].direct;
      if (!amount(rate))
        return pending('请在第 ' + (refs.length ? 22 : 23) + ' 题补齐前体 ' + r.cn + ' 的单位排放值。');
      const embedded = n(rate).times(n(r.amount)).toDecimalPlaces(5);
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
