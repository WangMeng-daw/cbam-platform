import { layout, types, routes, switches, gasTypes } from '../lib/filing.mjs';

export function reserve(history, client, now) {
  const day = Math.floor((now + 8 * 3600000) / 86400000);
  const count = history?.day === day ? history.count : 0;
  const recent = (history?.recent || []).filter((r) => now - r.at < 600000);
  if (count >= 50) return { error: 'day' };
  if (recent.filter((r) => r.client === client).length >= 3) return { error: 'ip' };
  return { day, count: count + 1, recent: [...recent, { client, at: now }] };
}

// Construct a closed vocabulary from all report layouts. The caller cannot set instructions,
// labels, arbitrary prose, a model name, or a destination for the upstream request.
const columns = new Map(),
  tables = new Map();
for (const type of types)
  for (const industry of Object.keys(routes)) {
    const data = {
      ...Object.fromEntries(Object.values(switches).map((k) => [k, k.startsWith('hasOwn') ? '适用' : '有'])),
      gasKinds: gasTypes,
      type,
      industry,
      goods: [{ annex: '否' }],
      continuous: '是',
      imported: '是',
      grid: '是',
      power: '是',
      transfer: '是',
      gas: '是',
      heat: '是',
      zero: '是',
      recent: '适用',
      consumption: '适用',
      used: '适用',
      plant: '适用',
      factors: '适用',
      actual: '适用',
      ppa: '适用',
    };
    for (const step of layout(data))
      for (const b of step.sections) {
        if (b.key) tables.set('add-' + b.key, b.title);
        for (const f of b.fields({
          unit: 'MWh',
          annex: '否',
          composition: '适用',
          realShare: 1,
          method: '计算法',
        })) {
          columns.set((b.key || 'main') + '-' + f.key, f);
        }
      }
  }

function requireValid(test) {
  if (!test) throw Error('invalid report');
}
function lookup(id) {
  requireValid(typeof id === 'string');
  const m = /^([a-zA-Z]+)-(\d{1,3})-([a-zA-Z0-9\u4e00-\u9fff]+)$/.exec(id);
  requireValid(m && (m[1] !== 'main' || m[2] === '0'));
  const f = columns.get(m[1] + '-' + m[3]);
  requireValid(f);
  return f;
}
function approved(id, v) {
  const f = lookup(id);
  requireValid(typeof v === 'string' && v.length > 0 && v.length < 40);
  let ok = false;
  if (Array.isArray(f.kind)) ok = f.kind.includes(v);
  else if (['num', 'pct', 'months'].includes(f.kind)) ok = /^-?(?:\d+\.?\d*|\.\d+)$/.test(v);
  else if (f.kind === 'year') ok = /^\d{4}$/.test(v);
  else if (f.kind === 'cn') ok = /^\d{8}$/.test(v);
  else if (f.key === 'unit') ok = ['t', 'MWh', 'kg', 'GJ', 'TJ', 'Nm³', 'm³', 'kWh'].includes(v);
  else if (f.kind === 'route') ok = Object.values(routes).flat().includes(v);
  else if (f.key === 'process') ok = /^工艺\d{1,3}$/.test(v);
  requireValid(ok);
  const unit = f.kind === 'pct' ? '%' : f.kind === 'num' ? f.hint : '';
  return [f.label + (unit ? ' (' + unit + ')' : ''), v];
}
export function validate(data) {
  requireValid(Object.keys(data).sort().join(',') === 'changes,checks,fields');
  const fields = {};
  for (const [id, pair] of Object.entries(data.fields)) {
    requireValid(Array.isArray(pair) && pair.length === 2);
    fields[id] = approved(id, pair[1]);
  }
  requireValid(fields['main-0-type'] && fields['main-0-industry']);
  const checks = data.checks.map(([id, , level, reason]) => {
    const label = tables.get(id) || lookup(id).label;
    requireValid(['错误', '预警'].includes(level));
    requireValid(
      ['缺少必填信息', '格式或范围有误', '数值或关联关系待核对', '比例或分配待核对', '排放计算待核对'].includes(
        reason,
      ),
    );
    return [id, label, level, reason];
  });
  const changes =
    data.changes === null
      ? null
      : data.changes.map(({ id, from, to }) => {
          requireValid(
            /^main-0-(total|output|indirect|purchasedTotal|period|type|industry)$/.test(id) &&
              fields[id]?.[1] === to,
          );
          return { id, from: approved(id, from)[1], to };
        });
  return { fields, checks, changes };
}
