import DecimalBase from 'decimal.js-light';

const Decimal = DecimalBase.clone({ precision: 120, rounding: DecimalBase.ROUND_HALF_UP });
const n = (v) => new Decimal(String(v).trim());
const valid = (v) => String(v).length < 40 && /^(?:\d+\.?\d*|\.\d+)$/.test(String(v).trim());
const clean = (v) => String(v ?? '').trim();
const site = (r) =>
  JSON.stringify([r.country, clean(r.sourceFacility).normalize('NFKC').replace(/\s+/g, ' ').toUpperCase()]);
const period = (r) => clean(r.period);
const by = (rows, key) => {
  const grouped = new Map();
  for (const r of rows) {
    const k = key(r);
    if (!grouped.has(k)) grouped.set(k, []);
    grouped.get(k).push(r);
  }
  return grouped;
};
export const sourceMethods = ['全部来源设施', '指定设施或子集'];
export const embeddedAt = (qty, see) => n(see).toDecimalPlaces(5).times(n(qty)).toDecimalPlaces(5);
function total(rows, field) {
  return rows.reduce((v, x) => v.plus(embeddedAt(x.batchAmount, x[field])), n(0));
}
function tonnes(rows) {
  return rows.reduce((v, x) => v.plus(n(x.batchAmount)), n(0));
}
export function weightedActual(rows) {
  if (!rows.length || rows.some((x) => !valid(x.batchAmount) || !n(x.batchAmount).gt(0) || !valid(x.direct)))
    return null;
  const qty = tonnes(rows),
    emissions = total(rows, 'direct');
  return { amount: qty.toFixed(), emissions: emissions.toFixed(5), weighted: emissions.div(qty).toFixed(5) };
}

// Each schedule reads the original batches. Q24 rows are NEVER inputs to Q25.
// A process's product already includes its own batches. For a pool spanning
// processes, replace only that contribution, using the unrounded pool ratio.
export function sourceWeights(
  rows,
  { year = '', indirect = false, rules = [], invalid = new Set(), processOrder = [] } = {},
) {
  const periods = [],
    multiple = [],
    issues = [],
    adjustments = new Map();
  const records = rows.map((row, index) => ({ ...row, index }));
  for (const [cn, materials] of by(records, (r) => r.cn)) {
    if (!cn) continue;
    const identified = materials.some((r) => clean(r.sourceFacility));
    const sites = by(materials, site);
    const multi = identified && sites.size > 1;
    const cross = [...sites.values()].some((group) => by(group, period).size > 1);
    const problem = (r, key, message) => issues.push({ cn, index: r.index, key, message: cn + ' ' + message });
    const missing = identified && materials.find((r) => !clean(r.sourceFacility));
    if (missing) {
      problem(missing, 'sourceFacility', '请补齐同一 CN 编码各实际值批次的来源设施。');
      continue;
    }
    let blocked = false;
    for (const r of materials) {
      const before = issues.length;
      if (
        period(r) &&
        (!/^[12]\d{3}$/.test(period(r)) || (year && +period(r) > +year) || (r.year && +period(r) > +r.year))
      )
        problem(r, 'period', '前体报告期须为四位年份，且不能晚于使用年份或成品报告期。');
      else if (period(r) && year && r.basis === '默认报告期' && period(r) !== String(year))
        problem(r, 'basis', '跨期批次请按实际生产时间填报，核对生产时间依据。');
      else if (r.year && year && String(r.year) !== String(year))
        problem(r, 'year', '使用年份应与成品报告期一致。');
      else if (cross || multi) {
        if (!period(r)) problem(r, 'period', '请补齐每个实际值批次的前体报告期。');
        else if (!valid(r.batchAmount) || !n(r.batchAmount).gt(0))
          problem(r, 'batchAmount', '跨期或多设施前体须逐批填写大于零的用量。');
        else if (!valid(r.direct)) problem(r, 'direct', '请填写本批次的非负直接嵌入排放。');
        else if (indirect && !valid(r.indirect)) problem(r, 'indirect', '请补齐每批实际值的间接嵌入排放。');
      }
      if (issues.length !== before || invalid.has(r.index) || !r.country || !r.process) blocked = true;
    }
    if (blocked || !(multi || cross)) continue;
    const describe = (list) =>
      [...by(list, site).values()]
        .map((group) => {
          const first = group[0];
          const years = [...by(group, period)]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([yr, part]) => yr + ' 年 ' + tonnes(part).toFixed() + ' t')
            .join('、');
          return (clean(first.sourceFacility) || '未标注设施') + '（' + first.country + '）' + years;
        })
        .join('。');
    function record(list, method) {
      const t = weightedActual(list);
      return {
        cn,
        details: method + '。' + describe(list) + '。',
        weightQty: t.amount,
        weightEmissions: t.emissions,
        direct: t.weighted,
        ...(indirect ? { indirect: total(list, 'indirect').div(t.amount).toFixed(5) } : {}),
      };
    }
    function allocate(pool, parts) {
      if (parts.length === 1 && parts[0].length === pool.length) return;
      // Distribute the last 0.00001 t units by largest remainder so the five-place
      // allocations of a shared pool sum exactly to its actual emissions.
      const units = total(pool, 'direct').times(100000),
        qty = tonnes(pool);
      const shares = parts.map((part) => {
        const numerator = units.times(tonnes(part));
        const floor = numerator.div(qty).toDecimalPlaces(0, Decimal.ROUND_DOWN);
        return { part, process: part[0].process, floor, remainder: numerator.minus(floor.times(qty)) };
      });
      const left = units.minus(shares.reduce((acc, x) => acc.plus(x.floor), n(0))).toNumber();
      shares.sort(
        (a, b) =>
          b.remainder.cmp(a.remainder) || processOrder.indexOf(a.process) - processOrder.indexOf(b.process),
      );
      shares.forEach(({ part, process, floor }, i) => {
        const assigned = floor.plus(i < left ? 1 : 0).div(100000);
        const next = n(adjustments.get(process) || 0)
          .plus(assigned)
          .minus(total(part, 'direct'));
        adjustments.set(process, next.toFixed(5));
      });
    }
    for (const list of sites.values()) {
      if (by(list, period).size < 2) continue;
      periods.push(record(list, '第 14(1) 条，按该设施各报告期批次用量加权'));
      if (!multi) allocate(list, [...by(list, (r) => r.process).values()]);
    }
    if (!multi) continue;
    const rule = rules.find((r) => r.cn === cn && r.scope === sourceMethods[1]);
    const perProcess = by(materials, (r) => r.process);
    if (!rule) {
      multiple.push({
        ...record(materials, '第 14(2) 条，按全部来源设施的批次用量加权'),
        scope: sourceMethods[0],
      });
      allocate(materials, [...perProcess.values()]);
    } else {
      // Only combine processes with the same documented set of suppliers.
      const subsets = by([...perProcess.values()], (part) => JSON.stringify([...new Set(part.map(site))].sort()));
      for (const parts of subsets.values()) {
        const pool = parts.flat();
        for (const part of parts) {
          const process = part[0].process;
          const evidence = rules.find((r) => r.cn === cn && r.process === process)?.evidence || '';
          multiple.push({
            ...record(pool, '第 14(3) 条，按本工艺实际使用的来源设施加权'),
            process,
            scope: sourceMethods[1],
            evidence,
          });
        }
        allocate(pool, parts);
      }
    }
  }
  return { periods, multiple, issues, adjustments };
}

// The calculator has one record per purchase and no separate Q21 ledger.
export function calculationBatches(rows, country, year, process) {
  return rows
    .filter((r) => r.basis === 'actual')
    .map((r) => ({
      cn: r.cn,
      country: r.country || country,
      process,
      sourceFacility: r.sourceFacility,
      period: clean(r.period) || String(year),
      batchAmount: r.quantity,
      direct: r.see,
    }));
}
