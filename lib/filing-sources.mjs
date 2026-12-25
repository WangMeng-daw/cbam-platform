import DecimalBase from 'decimal.js-light';

// Keep this module independent of filing.mjs, which also uses these totals in the report.
const Decimal = DecimalBase.clone({ precision: 90 });
const clean = (v) => String(v ?? '').trim();
const numeric = (v) => clean(v).length < 40 && /^(?:\d+\.?\d*|\.\d+)$/.test(clean(v));
const fixed = (n) => n.toFixed(5, Decimal.ROUND_HALF_UP);

function emptySource(row) {
  return !row || Object.entries(row).every(([key, value]) => ['method', 'process'].includes(key) || !clean(value));
}

export function sourceGroups(d) {
  const groups = new Map();
  for (const row of d?.sources ?? []) {
    if (emptySource(row)) continue;
    const process = clean(row.process);
    if (!groups.has(process)) groups.set(process, []);
    groups.get(process).push(row);
  }
  return groups;
}

export function sourceSum(rows, field) {
  return fixed(
    rows.reduce((total, row) => (numeric(row?.[field]) ? total.plus(clean(row[field])) : total), new Decimal(0)),
  );
}

export function sourceValue(value) {
  return numeric(value) ? fixed(new Decimal(clean(value))) : null;
}

export function processTotals(d) {
  return Array.from(sourceGroups(d), ([process, rows]) => ({
    process,
    direct: sourceSum(rows, 'allocated'),
    indirect: sourceSum(rows, 'indirect'),
    count: rows.length,
  }));
}

// The fuel emission factor has three decimals. The combined coefficient must retain
// all digits so the existing activity × coefficient check reproduces the result.
export function fuelSource(process, row) {
  const { name, unit, activity, ncv, ef } = row;
  if (!clean(name) || !clean(unit) || ![activity, ncv, ef].every(numeric) || !Number(ncv)) return null;
  const emissionFactor = new Decimal(clean(ef)).toFixed(3, Decimal.ROUND_HALF_UP);
  const factor = new Decimal(clean(ncv)).times(emissionFactor).div(1000).toFixed();
  const emissions = fixed(new Decimal(clean(activity)).times(factor));
  if (!numeric(factor) || !numeric(emissions)) return null;
  return {
    process,
    name: clean(name),
    method: '计算法',
    activity: clean(activity),
    unit: clean(unit),
    factor,
    detail: `低位热值 ${clean(ncv)} GJ/${clean(unit)} × 排放因子 ${emissionFactor} tCO₂/TJ ÷ 1000 = ${factor} tCO₂e/${clean(unit)}`,
    emissions,
    allocated: emissions,
  };
}

export function appendFuelSources(d, rows) {
  if (!rows.length) return d;
  const existing = (d.sources ?? []).filter(
    (r) =>
      !emptySource(r) ||
      (r?.method && r.method !== '计算法') ||
      (clean(r?.process) && r.process !== rows[0].process),
  );
  return { ...d, sources: [...existing, ...rows] };
}
