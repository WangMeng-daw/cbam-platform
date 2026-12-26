import { MetricNote } from './filing-metrics';
import { SourceTools } from './filing-sources';
import { ActualSchedule, AddBatch, DefaultNote, FillLinks, ProductSchedule, QuantityHelp } from './filing-links';
import { useId } from 'react';
import {
  metricDetails,
  switches,
  selected,
  isTonne,
  matchDefault,
  project,
  rankShares,
  pathOf,
  routes,
  logic,
  productValue,
  sum,
  rounded,
} from '../lib/filing.mjs';
import countries from '../lib/country-codes.json';
import { countryOptions } from '../lib/country-options.mjs';
const countryList = countryOptions(countries.records).slice(1);
const examples: any = {
  cn: '76041090',
  pct: '0–100',
  year: '2026',
  num: '0',
  lat: '23.1',
  lon: '113.3',
  memo: '按实际情况说明适用范围和依据',
  locode: 'CNCAN',
  address: '18 Lake Road, Guangzhou, China',
  months: '6',
  eori: 'DE123456789',
  country: 'China',
};
const textExamples: Record<string, string> = {
  operator: '示例铝业有限公司',
  registration: '统一社会信用代码或经营活动注册号',
  facility: '一号铝加工厂',
  registry: 'CBAM 登记系统中的设施编号',
  locode: 'CNCAN',
  name: '天然气、铝型材等对应名称',
  process: '挤压',
  route: '铝加工',
  supplier: '供电企业全称',
  proof: '供应商证明及燃料台账',
  nonGoods: '包装材料，产量 50 t',
  noOther: '无',
  sourceFacility: '铝锭一厂或设施识别码',
  detail: '低位热值、排放因子及氧化率来自燃料台账',
  details: '按不同来源的实际投入量加权',
  components: '按工艺分列各组分及对应排放量',
  gaps: '计量中断期间按同期平均用量估算',
  heatSite: '热力供应厂及设施代码',
  gasSite: '设施名称及识别码',
  recipient: '接收设施及识别码',
  recipientContact: '接收方电话或邮箱',
  powerSite: '电厂全称及设施编号',
  freeMethod: '适用基准值 × 当年因子',
  reducer: '焦炭',
  addendum: '已按申报人分别提交',
  gases: 'CO₂',
  author: '填报人姓名',
  unit: 't',
  contact: '邮箱或电话',
};
function Entry({ field: f, row, id, error, change, d, config }: any) {
  const list = useId(),
    v = selected(row, f.key) ?? '',
    kind = f.kind;
  const value = (x: any) => change(f.key, x);
  const sample =
    f.key === 'imported'
      ? '不适用'
      : kind === 'checks'
        ? f.hint[0]
        : Array.isArray(kind)
          ? kind[0]
          : f.key === 'unit' && id.startsWith('sources-')
            ? 'TJ'
            : f.key === 'unit' && d.industry === '电力'
              ? 'MWh'
              : f.key === 'name' && f.hint === '如公共电网'
                ? '公共电网'
                : f.key === 'formula'
                  ? '天然气用量 2 TJ × 56.100 tCO₂e/TJ = 112.20000 tCO₂e'
                  : f.key === 'evidence'
                    ? id.startsWith('multiple-')
                      ? '分工艺领料台账及批次凭证编号'
                      : '已向核查方提供购电协议及输电记录'
                    : kind === 'pct'
                      ? '25'
                      : kind === 'num'
                        ? '100'
                        : textExamples[f.key] || examples[kind] || f.label;
  const options =
    f.key === 'sourceFacility'
      ? Array.from(
          new Set<string>(
            [
              ...(d.actuals || [])
                .filter((r: { cn?: string }) => r.cn === row.cn)
                .map((r: { sourceFacility?: string }) => r.sourceFacility),
              ...(d.origins || [])
                .filter((r: { cn?: string }) => r.cn === row.cn)
                .map((r: { registry?: string; facility?: string }) => r.registry || r.facility),
            ].filter(Boolean),
          ),
        ).map((s) => [s, '已有设施'])
      : kind === 'cn'
        ? (config.productOptions || config.products).map((p: any) => [p.cn, p.name])
        : kind === 'country'
          ? countryList.map((p: any) => [p.label.split(' · ').slice(1).join(' · '), p.value + ' ' + p.searchText])
          : kind === 'route'
            ? routes[d.industry as keyof typeof routes].map((x) => [x, x])
            : kind === 'process'
              ? d.processes.filter((p: any) => p.process).map((p: any) => [p.process, p.route])
              : f.key === 'name' && f.hint === '如公共电网'
                ? [['公共电网', '公共电网']]
                : null;
  const actual = id.startsWith('actuals-');
  const weighted = id.startsWith('multiple-') || id.startsWith('periods-');
  const switchGroup = f.key === 'hasPeriods' ? 'periods' : f.key === 'hasMultiple' ? 'multiple' : '';
  const autoStatus =
    switchGroup && !(d[switchGroup] || []).some((x: { weightQty?: string }) => x.weightQty == null);
  const linkedBatch = d.syncSource && (actual || weighted);
  const autoWeight = !!autoStatus || (weighted && row.weightQty != null && !['scope', 'evidence'].includes(f.key));
  const calculated = id.startsWith('goods-') && ['direct', 'share', 'quality'].includes(f.key);
  const attrs = {
    id,
    'aria-label': f.label,
    'aria-invalid': !!error && !error.warn,
    'aria-describedby': id + '-tip',
    value: v,
    onChange: (e: any) => value(['locode', 'eori'].includes(kind) ? e.target.value.toUpperCase() : e.target.value),
  };
  return (
    <div className={'fr-field ' + (['checks', 'memo'].includes(kind) ? 'fr-wide' : '')}>
      <label htmlFor={id}>
        {f.label}
        {calculated || linkedBatch || autoWeight ? (
          <span className="fr-calculated">{d.syncSource ? '同步' : '自动计算'}</span>
        ) : (
          !f.optional && <b> *</b>
        )}
        {f.optional &&
          !linkedBatch &&
          !autoWeight &&
          !weighted &&
          (f.key === 'batchAmount' ? '（多批次时填写）' : '（选填）')}
      </label>
      {(autoWeight || linkedBatch) && kind === 'memo' ? (
        <output id={id} tabIndex={-1} aria-label={f.label} className="fr-weight-detail">
          {v}
        </output>
      ) : autoWeight ? (
        <input {...attrs} readOnly />
      ) : linkedBatch ? (
        <input {...attrs} readOnly placeholder="从完整报告同步" />
      ) : calculated ? (
        <input {...attrs} readOnly placeholder={d.syncSource ? '待同步' : '待补齐核算数据'} />
      ) : kind === 'checks' ? (
        <div className="fr-row" id={id} tabIndex={-1}>
          {f.hint.map((x: string) => (
            <label key={x}>
              <input
                type="checkbox"
                checked={v.includes(x)}
                onChange={(e) => value(e.target.checked ? [...v, x] : v.filter((y: string) => y !== x))}
              />
              {x}
            </label>
          ))}
        </div>
      ) : Array.isArray(kind) ? (
        <select {...attrs}>
          {f.key !== 'scope' && !Object.values(switches).includes(f.key) && (
            <option value="">{f.key === 'rateBasis' ? '自动匹配' : '请选择'}</option>
          )}
          {kind.map((x) => (
            <option key={x} value={x}>
              {f.key === 'imported' ? (x === '是' ? '适用' : '不适用') : x}
            </option>
          ))}
        </select>
      ) : kind === 'memo' ? (
        <textarea {...attrs} rows={3} placeholder={sample} />
      ) : (
        <>
          <input
            {...attrs}
            list={options ? list : undefined}
            inputMode={['num', 'pct', 'months', 'lat', 'lon', 'year'].includes(kind) ? 'decimal' : 'text'}
            placeholder={'例如 ' + sample}
          />
          {options && (
            <datalist id={list}>
              {options.map(([key, label]: string[], i: number) => (
                <option key={i} value={key}>
                  {label}
                </option>
              ))}
            </datalist>
          )}
        </>
      )}
      {error && (
        <small className={error.warn ? 'fr-notice' : 'fr-error'}>
          {error.warn ? '建议核实 · ' : ''}
          {error.message}
        </small>
      )}
      <small id={id + '-tip'}>
        {autoStatus
          ? f.key === 'hasPeriods'
            ? '按同一来源设施的不同报告期自动判断'
            : '按同一 CN 编码的不同来源设施自动判断'
          : autoWeight || (linkedBatch && weighted)
            ? ['direct', 'indirect'].includes(f.key)
              ? 'tCO₂e/t · 保留五位小数'
              : kind === 'num'
                ? f.hint
                : '根据实际值批次带入'
            : actual && f.key === 'direct'
              ? 'tCO₂e/t · 本批次实际值'
              : calculated
                ? f.key === 'share'
                  ? '% · 保留两位小数'
                  : f.key === 'direct'
                    ? 'tCO₂e / 功能单位 · 保留五位小数'
                    : '依据默认值排放在总量中的占比确定'
                : typeof f.hint === 'string' && f.hint
                  ? f.hint
                  : Array.isArray(kind)
                    ? '按本报告期实际情况选择'
                    : kind === 'checks'
                      ? '可多选，勾选所有适用项'
                      : kind === 'num'
                        ? '填写非负数，如 100'
                        : kind === 'memo'
                          ? '填写依据或计算过程'
                          : '按原始记录填写'}
        {!calculated &&
          !autoWeight &&
          !weighted &&
          !linkedBatch &&
          !['num', 'memo'].includes(kind) &&
          !String(f.hint || '').includes(sample) && <>　例：{sample}</>}
      </small>
    </div>
  );
}
export function FilingFields({ step, d, set, issues, checked, config, profiles }: any) {
  const metrics = step.sections.some((b: { key?: string }) => b.key === 'goods') ? metricDetails(d) : [];
  const patch = (obj: any) => set({ ...d, ...obj });
  function change(b: any, i: number, key: string, value: any) {
    const row = b.key ? d[b.key][i] : d,
      fields = { ...row, [key]: value };
    if (key === 'cn') {
      const p = config.products.find((a: any) => a.cn === value);
      const previous = config.products.find((a: { cn: string }) => a.cn === row.cn);
      if (!row.name || row.name === previous?.name) fields.name = p?.name || '';
      if (b.key === 'routeOutput')
        fields.unit = d.goods.find((g: { cn?: string }) => g.cn === value)?.unit || fields.unit;
    }
    if (key === 'country' && value === value.toUpperCase()) {
      const country = countries.records.find((r) => r.code === value.toUpperCase());
      if (country) fields.country = country.name;
    }
    if (b.key === 'actuals') {
      if (key === 'period' && /^[12]\d{3}$/.test(value) && value !== String(d.period))
        fields.basis = '实际生产时间';
      if (key === 'basis' && value === '默认报告期') fields.period = d.period;
    }
    if (b.key === 'multiple' && key === 'scope') {
      patch({ multiple: d.multiple.map((x: { cn?: string }) => (x.cn === row.cn ? { ...x, scope: value } : x)) });
      return;
    }
    if (b.key === 'defaults' && ['cn', 'country'].includes(key)) {
      const ref = matchDefault(config, fields.cn, fields.country, d.period);
      const old = matchDefault(config, row.cn, row.country, d.period);
      if (ref) fields.value = ref.value;
      else if (old && +row.value === +old.value) fields.value = '';
    }
    if (!b.key) {
      const group = Object.entries(switches).find(([, flag]) => flag === key)?.[0];
      if (group && ['有', '适用'].includes(value) && !d[group]?.length) fields[group] = [initial(group)];
      set(
        key === 'gasKinds' ||
          (['否', '无', '不适用'].includes(value) &&
            Array.isArray(b.fields(row).find((f: any) => f.key === key)?.kind))
          ? project(fields)
          : fields,
      );
      return;
    }
    if (b.key === 'sources' && fields.method === '计算法' && ['activity', 'factor'].includes(key)) {
      const complete = [fields.activity, fields.factor].every(
        (v) => /^(?:\d+\.?\d*|\.\d+)$/.test(String(v ?? '').trim()) && String(v).length < 40,
      );
      const emission = complete ? productValue(fields) : '';
      if (row.allocated == null || row.allocated === '' || String(row.allocated) === String(row.emissions))
        fields.allocated = emission;
      fields.emissions = emission;
    }
    if (b.key === 'routeOutput') {
      if (key === 'process')
        fields.route = d.processes.find((x: { process?: string }) => x.process === value)?.route || '';
      if (isTonne(fields.unit) || !fields.unit) {
        delete fields.altAmount;
        delete fields.altUnit;
      }
    }
    const next: any = { [b.key]: d[b.key].map((r: any, j: number) => (j === i ? fields : r)) };
    if (b.key === 'processes' && key === 'route' && d.routeOutput)
      next.routeOutput = d.routeOutput.map((x: { process?: string }) =>
        x.process === row.process ? { ...x, route: value } : x,
      );
    if (b.key === 'processes' && key === 'process') {
      for (const k of [
        'goods',
        'topGoods',
        'buy',
        'actuals',
        'own',
        'sources',
        'balance',
        'electricityByProcess',
        'usedPrecursors',
        'routeOutput',
      ])
        if (d[k])
          next[k] = d[k].map((r: any) =>
            (row.process ? r.process === row.process : !r.process && d.processes.length === 1)
              ? { ...r, process: value }
              : r,
          );
    }
    if (['annex', 'composition', 'method'].includes(key)) set(project({ ...d, ...next }));
    else {
      if (key === 'realShare' && !(+value > 0)) delete fields.verified;
      patch(next);
    }
  }
  function initial(key: string) {
    const first = d.processes?.length === 1 ? d.processes[0].process : '';
    const init: any = {
      goods: { unit: d.goods?.[0]?.unit || 't' },
      actuals: { period: d.period, year: d.period, basis: '默认报告期' },
      sources: { method: '计算法' },
      supply: { name: '公共电网' },
      routeOutput: { route: first ? d.processes[0].route : '', unit: d.goods?.[0]?.unit || 't' },
    };
    return { process: first, ...init[key] };
  }
  function add(b: { key: string }) {
    patch({ [b.key]: [...(d[b.key] || []), initial(b.key)] });
  }
  return (
    <>
      {step.sections.map((b: any) => {
        const list = b.key ? d[b.key] || [] : [d];
        const weighted = ['periods', 'multiple'].includes(b.key);
        return (
          <section className="fr-section" key={b.title}>
            <div className="fr-row">
              <h3>{b.title}</h3>
              {b.key && !weighted && (
                <button
                  className="fr-link"
                  id={'add-' + b.key}
                  disabled={list.length >= b.max || (b.key === 'actuals' && !!d.syncSource)}
                  onClick={() => add(b)}
                >
                  ＋ 添加一行
                </button>
              )}
              {b.key === 'goods' && profiles.products.length > 0 && (
                <select
                  value=""
                  aria-label="带入产品档案"
                  onChange={(e) => {
                    const p = profiles.products.find((x: any) => x.id === e.target.value);
                    if (p)
                      patch({
                        goods: [
                          ...list.filter((g: any) => g.cn || g.name || g.amount),
                          { cn: p.cn, name: p.name, process: d.processes[0]?.process, unit: 't', annex: '是' },
                        ],
                      });
                  }}
                >
                  <option value="">带入产品档案</option>
                  {profiles.products.map((p: any) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.cn}
                    </option>
                  ))}
                </select>
              )}
              {b.key === 'topGoods' && (
                <button
                  className="fr-link"
                  onClick={() => {
                    const total = Number(sum(d.goods, 'amount'));
                    if (!total) return;
                    patch({
                      topGoods: rankShares(d.goods).map((g: { process?: string }) => ({
                        ...g,
                        process: g.process || (d.processes.length === 1 ? d.processes[0].process : ''),
                      })),
                    });
                  }}
                  disabled={!Number(sum(d.goods, 'amount'))}
                >
                  按产品产量生成
                </button>
              )}
              <FillLinks d={d} group={b.key} patch={patch} config={config} />
              {b.fields({})[0]?.key === 'formula' && (
                <button className="fr-link" onClick={() => patch({ formula: '【自动】' + logic(d) })}>
                  从排放源生成说明
                </button>
              )}
            </div>
            {b.help && <p>{b.help}</p>}
            <QuantityHelp field={b.fields({})[0]?.key} d={d} patch={patch} />
            {b.key === 'sources' && <SourceTools d={d} set={set} />}
            {!list.length && (
              <small className={b.min && checked ? 'fr-error' : ''}>
                {b.min ? '至少添加一行' : '无 · 涉及时添加明细'}
              </small>
            )}
            {list.map((row: any, i: number) => (
              <div key={i} className={b.key ? 'fr-line' : ''}>
                {b.key && (
                  <div className="fr-row">
                    <strong>
                      {b.key === 'actuals' ? '批次' : '明细'} {i + 1}
                    </strong>
                    {b.key === 'actuals' && !d.syncSource && <AddBatch d={d} index={i} patch={patch} />}
                    {b.key === 'sources' && row.method === '计算法' && (
                      <button
                        className="fr-link"
                        disabled={row.activity == null || row.factor == null}
                        onClick={() => {
                          const emissions = productValue(row);
                          patch({
                            sources: list.map((x: any, j: number) =>
                              i === j ? { ...x, emissions, allocated: emissions } : x,
                            ),
                          });
                        }}
                      >
                        按活动数据计算并归属
                      </button>
                    )}
                    {list.length > b.min &&
                      !(b.key === 'actuals' && d.syncSource) &&
                      !(weighted && (d.syncSource || row.weightQty != null)) && (
                        <button
                          className="fr-link fr-danger"
                          onClick={() => patch({ [b.key]: list.filter((_: any, j: number) => i !== j) })}
                        >
                          移除
                        </button>
                      )}
                  </div>
                )}
                <div className="fr-grid">
                  {b.fields(row).map((f: any) => {
                    if (
                      weighted &&
                      f.optional &&
                      (row.weightQty == null || (['process', 'evidence'].includes(f.key) && !row.process))
                    )
                      return null;
                    const id = pathOf(b, i, f.key),
                      error =
                        issues.find((x: any) => !x.warn && x.id === id) || issues.find((x: any) => x.id === id);
                    return (
                      <Entry
                        key={id}
                        id={id}
                        d={d}
                        config={config}
                        row={row}
                        field={f}
                        error={
                          checked ||
                          f.key === 'rateBasis' ||
                          f.key === 'batchAmount' ||
                          f.key === 'sourceFacility' ||
                          (row[f.key] != null && row[f.key] !== '')
                            ? error
                            : null
                        }
                        change={(key: string, v: any) => change(b, i, key, v)}
                      />
                    );
                  })}
                </div>
                {b.key === 'goods' && (
                  <MetricNote
                    metric={metrics[i]}
                    row={row}
                    index={i}
                    change={(key: string, v: string) => change(b, i, key, v)}
                  />
                )}
                {b.key === 'defaults' && (
                  <DefaultNote
                    d={d}
                    row={row}
                    config={config}
                    change={(key: string, v: number) => change(b, i, key, v)}
                  />
                )}
              </div>
            ))}
            {b.key === 'actuals' && <ActualSchedule d={d} />}
            {b.key === 'goods' && d.type === '完整报告' && <ProductSchedule d={d} />}
            {b.key &&
              ['sources', 'goods', 'buy', 'routeOutput'].includes(b.key) &&
              !(b.key === 'goods' && d.type === '完整报告') && (
                <p>
                  当前合计{' '}
                  {b.key === 'sources'
                    ? rounded(sum(list, 'emissions')) + ' tCO₂e'
                    : sum(list, 'amount') + ' ' + (b.key === 'buy' ? 't' : list[0]?.unit || '')}
                </p>
              )}
          </section>
        );
      })}
    </>
  );
}
