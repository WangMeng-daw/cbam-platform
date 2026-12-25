import { useState } from 'react';
import { logic } from '../lib/filing.mjs';
import {
  appendFuelSources,
  fuelSource,
  processTotals,
  sourceGroups,
  sourceSum,
  sourceValue,
} from '../lib/filing-sources.mjs';

type Source = {
  name?: string;
  activity?: string | number;
  unit?: string;
  allocated?: string | number;
  indirect?: string | number;
};
type SourceData = {
  sources?: Source[];
  goods?: { annex?: string }[];
  processes?: { process?: string }[];
  formula?: string;
};
type Props = { d: SourceData; set: (next: SourceData) => void };

const initial = [
  { name: '天然气燃烧', unit: '1000Nm3', activity: '', ncv: '48', ef: '56.100' },
  { name: '柴油燃烧', unit: 't', activity: '', ncv: '43', ef: '74.100' },
  { name: '液化石油气燃烧', unit: 't', activity: '', ncv: '47.3', ef: '63.100' },
];
const columns = ['name', 'unit', 'activity', 'ncv', 'ef'] as const;
const filled = (v: unknown) => String(v ?? '').trim() !== '';

function FuelBatch({ d, set }: Props) {
  const [draft, edit] = useState(initial);
  const [selected, choose] = useState('');
  const [status, notify] = useState('');
  const options = (d.processes || []).map((p) => p.process || '').filter(filled);
  const process = options.length === 1 ? options[0] : options.includes(selected) ? selected : '';
  const preview = draft.map((row) => fuelSource(process, row));
  const rows = preview.filter((r) => r !== null);
  const valid = process && rows.length && rows.length === draft.filter((r) => filled(r.activity)).length;
  const update = (next: typeof initial) => {
    edit(next);
    notify('');
  };
  function append() {
    if (!valid) return;
    const next = appendFuelSources(d, rows);
    if (!filled(d.formula) || String(d.formula).startsWith('【自动】')) next.formula = '【自动】' + logic(next);
    set(next);
    edit(draft.map((row) => ({ ...row, activity: '' })));
    notify(`已为${process}添加 ${rows.length} 条源流，可在下方明细中核对归属排放。`);
  }

  return (
    <details className="fr-banner">
      <summary>
        <strong>按同一工艺批量录入燃料源流</strong>
      </summary>
      <p>
        用量 × 低位热值 × 排放因子 ÷ 1000
        得出燃烧排放量。请按实际情况核对示例热值和因子，排放因子按三位小数计算。用量留空的行将跳过。
      </p>
      <label className="fr-field">
        所属生产工艺
        <select
          value={process}
          disabled={!options.length}
          onChange={(e) => {
            choose(e.target.value);
            notify('');
          }}
        >
          {options.length !== 1 && (
            <option value="">{options.length ? '请选择生产工艺' : '请先在工艺清单填写生产工艺'}</option>
          )}
          {options.map((p, i) => (
            <option key={i} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>
      {draft.map((row, i) => {
        const labels = [
          '源流名称',
          '用量单位',
          '用量',
          '低位热值 (GJ/' + (row.unit || '单位') + ')',
          '排放因子 (tCO₂/TJ)',
        ];
        const invalid = filled(row.activity) && !preview[i];
        return (
          <div className="fr-line" key={i}>
            <div
              className="fr-grid"
              style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(135px, 100%), 1fr))' }}
            >
              {columns.map((key, j) => (
                <label className="fr-field" key={key}>
                  {labels[j]}
                  <input
                    aria-label={`燃料 ${i + 1} ${labels[j]}`}
                    inputMode={j > 1 ? 'decimal' : 'text'}
                    value={row[key]}
                    onChange={(e) => update(draft.map((r, n) => (n === i ? { ...r, [key]: e.target.value } : r)))}
                  />
                </label>
              ))}
            </div>
            <div className="fr-row">
              {invalid ? (
                <small className="fr-error">请填写名称和单位，用量与因子应为非负数，低位热值应为正数。</small>
              ) : (
                <small>排放量 {preview[i]?.emissions ?? '—'} tCO₂e</small>
              )}
              {draft.length > 1 && (
                <button
                  type="button"
                  className="fr-link fr-danger"
                  onClick={() => update(draft.filter((_, n) => n !== i))}
                >
                  移除此燃料
                </button>
              )}
            </div>
          </div>
        );
      })}
      <div className="fr-row">
        <button
          type="button"
          className="fr-link"
          onClick={() => update([...draft, { name: '', unit: 't', activity: '', ncv: '', ef: '' }])}
        >
          ＋ 其他燃料
        </button>
        <button type="button" className="button primary" disabled={!valid} onClick={append}>
          添加至源流明细
        </button>
        <span role="status">
          {status || (rows.length ? '待添加排放量 ' + sourceSum(rows, 'emissions') + ' tCO₂e' : '')}
        </span>
      </div>
    </details>
  );
}

export function SourceTools({ d, set }: Props) {
  const groups = sourceGroups(d);
  const totals = processTotals(d);
  const indirect = d.goods?.some((g) => g.annex === '否');
  const assigned = (direct: string, value: string) =>
    `直接 ${direct} tCO₂e` + (indirect ? ` · 间接 ${value} tCO₂e` : '');
  return (
    <>
      <FuelBatch d={d} set={set} />
      {!!totals.length && (
        <div className="fr-banner">
          <strong>按工艺汇总归属排放</strong>
          {totals.map((t) => (
            <div key={t.process} className="fr-line">
              <strong>
                {t.process || '待选工艺'} · {t.count} 条源流
              </strong>
              {groups.get(t.process).map((r: Source, i: number) => (
                <div key={i} className="fr-row" style={{ margin: '6px 0' }}>
                  <span>
                    {r.name || '待填源流'} · {filled(r.activity) ? r.activity : '待填'} {r.unit}
                  </span>
                  <small>{assigned(sourceValue(r.allocated) ?? '待填', sourceValue(r.indirect) ?? '待填')}</small>
                </div>
              ))}
              <strong>小计 · {assigned(t.direct, t.indirect)}</strong>
            </div>
          ))}
          <strong>合计 · {assigned(sourceSum(d.sources, 'allocated'), sourceSum(d.sources, 'indirect'))}</strong>
          <p>汇总仅统计已填写的归属排放。第 7 题设施总量需单独填写。</p>
        </div>
      )}
    </>
  );
}
