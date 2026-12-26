import { baseReference, isTonne, matchDefault, outputReady, productList, rounded, sum } from '../lib/filing.mjs';

type Row = {
  rateBasis?: string;
  cn?: string;
  name?: string;
  country?: string;
  process?: string;
  route?: string;
  unit?: string;
  amount?: string | number;
  altAmount?: string | number;
  direct?: string | number;
  value?: string | number;
};
type Group = 'goods' | 'routeOutput' | 'defaults' | 'actuals';
type Report = { period: string; type: string; goods: Row[]; buy?: Row[]; topGoods?: Row[] } & Partial<
  Record<Group, Row[]>
>;
type Patch = (fields: Record<string, unknown>) => void;
type Library = { defaults: unknown[] };
export function DefaultNote({
  d,
  row,
  config,
  change,
}: {
  d: Report;
  row: Row;
  config: Library;
  change: (field: string, value: number) => void;
}) {
  const ref = matchDefault(config, row.cn, row.country, d.period);
  const source = baseReference(config, row.cn, row.country);
  if (!ref && !source) return null;
  return (
    <div className="fr-banner">
      <strong>
        默认值依据 · {row.cn} · {row.country} · tCO₂e/t
      </strong>
      {source && (
        <p>
          V3 表基础值为 {rounded(source.base)}。
          {ref ? '本报告期采用含加价的年度值。' : '该基础值仅供对照，不能作为已发布的年度默认值。'}
        </p>
      )}
      {ref && (
        <p>
          {d.period} 年适用值为 {rounded(ref.value)}。
          {ref.source?.includes('默认值（铝产品）V3') ? '数据来自 ' + ref.source + '。' : ''}
        </p>
      )}
      {source && +d.period === 2025 && !ref && (
        <button type="button" className="fr-link" onClick={() => change('value', source.base)}>
          按 2025 年示例带入基础值（试填）
        </button>
      )}
    </div>
  );
}

export function QuantityHelp({ field, d, patch }: { field: string; d: Report; patch: Patch }) {
  const output = field === 'output',
    list = output ? d.goods : d.buy;
  if (d.type !== '完整报告' || !['output', 'purchasedTotal'].includes(field)) return null;
  const ready = outputReady(list),
    total = sum(list || [], 'amount');
  const unit = output ? d.goods[0]?.unit : 't';
  return (
    <div className="fr-banner">
      <strong>
        {output ? '第 31 题产品清单' : '第 21 题外购前体'} · {ready ? '合计 ' + total + ' ' + unit : '待填写明细'}
      </strong>
      <p>
        {output
          ? '第 13 题核对第 15 题每行的本工艺产量之和。填写各行产量后，系统会生成第 31 题清单。'
          : '此处核对第 21 题各行外购前体用量的合计。没有外购前体时填 0。'}
      </p>
      {ready && (
        <button type="button" className="fr-link" onClick={() => patch({ [field]: total })}>
          带入第 {output ? 31 : 21} 题合计
        </button>
      )}
    </div>
  );
}

export function ProductSchedule({ d }: { d: Report }) {
  const list = productList(d);
  return (
    <div className="fr-banner">
      <h3>31 · 按生产路线分列的产品清单</h3>
      {list.map((r: Row, i: number) => (
        <div className="fr-line" key={i}>
          <strong>
            {r.cn || '待填 CN'} · {r.name || '待填产品'}
          </strong>
          <div>
            {r.process || '工艺未指定'} / {r.route || '路线未指定'} · {r.amount || '待填'} {r.unit}
          </div>
        </div>
      ))}
      {outputReady(list) && (
        <strong>
          第 31 题合计 · {sum(list, 'amount')} {list[0]?.unit}
        </strong>
      )}
    </div>
  );
}

export function FillLinks({
  d,
  group,
  patch,
  config,
}: {
  d: Report;
  group: Group;
  patch: Patch;
  config: Library;
}) {
  if (d.type !== '完整报告') return null;
  const list = d[group] || [];
  if (group === 'routeOutput') {
    const copy = () => {
      if (list.some((r) => r.cn || r.amount || r.altAmount) && !confirm('用第 31 题清单替换当前第 34 题明细？'))
        return;
      patch({
        routeOutput: productList(d).map(({ cn, process, route, unit, amount }: Row) => ({
          cn,
          process,
          route,
          unit,
          amount,
          ...(unit && !isTonne(unit) ? { altUnit: unit, altAmount: amount } : {}),
        })),
      });
    };
    return (
      <button type="button" className="fr-link" disabled={!outputReady(d.goods)} onClick={copy}>
        从第 31 题带入清单
      </button>
    );
  }
  if (!['defaults', 'actuals', 'goods'].includes(group)) return null;
  const product = group === 'goods';
  const fields = product ? d.topGoods : d.buy;
  const available = fields?.filter(
    (r) =>
      r.cn && r.name && (product || !r.rateBasis || r.rateBasis === (group === 'defaults' ? '默认值' : '实际值')),
  );
  if (!available?.length) return null;
  function copy(r: Row) {
    const { cn, name, country, process } = r;
    const init = product ? { cn, name, process } : { cn, name, country };
    const ref = group === 'defaults' ? matchDefault(config, cn, country, d.period) : undefined;
    const copied = ref ? { ...init, value: ref.value } : init;
    const i = list.findIndex(
      (item) =>
        !item.cn &&
        !item.name &&
        !item.country &&
        !String(item.value ?? '') &&
        !String(item.direct ?? '') &&
        !String(item.amount ?? ''),
    );
    if (i >= 0) patch({ [group]: list.map((x, j) => (i === j ? { ...x, ...copied } : x)) });
    else patch({ [group]: [...list, product ? { unit: d.goods[0]?.unit || 't', ...copied } : copied] });
  }
  return (
    <select
      value=""
      aria-label={product ? '带入重点产品' : '带入外购前体'}
      onChange={(e) => copy(available[Number(e.target.value)])}
    >
      <option value="">{product ? '带入第 2c 题重点产品' : '带入第 21 题外购前体'}</option>
      {available.map((r, i) => (
        <option key={i} value={i}>
          {r.cn} · {r.name} · {product ? r.process : r.country}
          {!product && r.amount != null ? ' · ' + r.amount + ' t' : ''}
        </option>
      ))}
    </select>
  );
}
