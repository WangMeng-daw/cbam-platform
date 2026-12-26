import { sourceMethods } from './precursor-weighting.mjs';
import {
  actualBatches,
  assignBatchProcesses,
  batchSchedules,
  productMetrics,
  purchaseRates,
} from './filing-metrics.mjs';
import { processTotals } from './filing-sources.mjs';
import DecimalBase from 'decimal.js-light';
const Decimal = DecimalBase.clone({ precision: 90 });

export const routes = {
  铝制品: ['原铝冶炼', '再生铝生产', '铝加工'],
  钢铁: ['烧结', '直接还原', '高炉炼铁', '转炉炼钢', '电炉炼钢', '钢材加工'],
  水泥: ['煅烧', '熟料生产', '水泥粉磨'],
  化肥: ['合成氨', '硝酸生产', '尿素生产', '混合肥生产'],
  氢气: ['蒸汽重整', '水电解'],
  电力: ['独立发电', '热电联产'],
  其他: [],
};
export const types = ['完整报告', '简明报告'];
export const states = ['暂存', '待提交', '已提交', '已驳回', '已归档'];
export const template = '2026.12.26 · IV.3';
export const titleOf = (d) => [d.operator || '未填运营商', d.facility || '未填设施', d.period, d.type].join('_');
export function fresh(type = types[0], industry = '铝制品', period = String(new Date().getFullYear())) {
  return {
    type,
    industry,
    period,
    processes: [{}],
    goods: [
      {
        unit: industry === '电力' ? 'MWh' : 't',
        annex: ['铝制品', '钢铁', '氢气'].includes(industry) ? '是' : '否',
      },
    ],
    sources: [{ method: '计算法' }],
    topGoods: [{}],
    noOther: '无',
    nonGoods: '无',
    imported: '否',
    continuous: '否',
    zero: '否',
    heat: '否',
    grid: '否',
    power: '否',
    gas: '否',
    transfer: '否',
    recent: '不适用',
    consumption: '不适用',
    used: '不适用',
    plant: '不适用',
    factors: '不适用',
    ppa: '不适用',
    actual: '不适用',
    purchasedTotal: '0',
  };
}
export function identity(r = {}) {
  return {
    operator: r.operatorName || '',
    registration: r.registration || '',
    address: r.operatorAddress || '',
    facility: r.installationName || '',
    registry: r.registry || '',
    locode: r.locode || '',
    siteAddress: r.installationAddress || '',
    lat: r.latitude ?? '',
    lon: r.longitude ?? '',
    author: r.representative || '',
    contact: r.email || r.telephone || '',
  };
}
export function example() {
  return {
    ...fresh(types[0], '铝制品', '2026'),
    operator: '示例铝业',
    registration: 'DEMO20260001',
    address: '18 Lake Road, Guangzhou, China',
    facility: '示例一厂',
    registry: 'DEMO-01',
    locode: 'CNCAN',
    siteAddress: '20 Lake Road, Guangzhou, China',
    lat: '23.1',
    lon: '113.3',
    author: '演示填报人',
    processes: [{ process: '挤压', route: '铝加工' }],
    topGoods: [{ process: '挤压', name: '型材', cn: '76041090', share: '100' }],
    fuels: [{ name: '天然气', share: '100' }],
    total: '112.2',
    output: '1000',
    goods: [
      {
        process: '挤压',
        cn: '76041090',
        name: '型材',
        unit: 't',
        amount: '1000',
        direct: '0.11220',
        composition: '不适用',
        quality: '监测确定',
        share: '0',
        annex: '是',
        scrap: '20',
        treated: '10',
        other: '0.5',
        free: '0',
        confirmed: '是',
        freeMethod: '演示用零分配假设，须按实际基准复核',
      },
    ],
    sources: [
      {
        method: '计算法',
        process: '挤压',
        name: '天然气燃烧',
        activity: '2',
        unit: 'TJ',
        factor: '56.1',
        emissions: '112.2',
        allocated: '112.2',
      },
    ],
    formula: '天然气活动数据 2 TJ × 56.1 tCO₂e/TJ。间接排放不适用。',
    demo: '是',
  };
}
export function fromCalculation(input, result, config) {
  const d = { ...fresh(types[0], '铝制品', String(input.year)), ...identity(input.report) };
  if (!result?.products?.length) {
    const name = input.productName || config.products.find((p) => p.cn === input.cn)?.name;
    Object.assign(d.goods[0], { cn: input.cn, name, amount: input.production || '' });
    return d;
  }
  d.goods = [];
  d.processes = [];
  d.sources = [];
  d.own = [];
  d.buy = [];
  d.defaults = [];
  d.actuals = [];
  const batchInputs =
    result.products.flatMap((p) => p.purchases || []).filter((x) => x.basis === 'actual').length > 1;
  for (const [i, p] of result.products.entries()) {
    const process = '工序 ' + (i + 1),
      route = routes.铝制品[p.kind === 'primary' ? 0 : p.kind === 'recycled' ? 1 : 2];
    d.processes.push({ process, route });
    d.goods.push({
      process,
      name: p.name,
      cn: p.cn,
      unit: 't',
      amount: p.production,
      direct: p.see,
      free: p.sefa,
      annex: '是',
    });
    const inputRow = input.products?.find((a) => a.id === p.id);
    const parts = p.activityRows?.length
      ? p.activityRows
      : [{ name: '实际值核算 · ' + p.name, activity: p.production, unit: 't', emissions: p.direct }];
    for (const row of parts)
      d.sources.push({
        ...row,
        process,
        method: row.factor == null ? '其他方法' : '计算法',
        allocated: row.emissions,
      });
    for (const x of p.sources || inputRow?.precursors || []) {
      const up = result.products.find((a) => a.id === x.productId);
      if (up)
        d.own.push({
          process,
          cn: up.cn,
          name: up.name,
          amount: x.quantity,
          allocation: dec(x.quantity).times(100).div(up.production).toFixed(5, Decimal.ROUND_HALF_UP),
          assigned: x.emissions,
        });
    }
    if (p.benchmark != null && config.rules?.phaseFactors?.[input.year] != null)
      d.goods[i].freeMethod =
        '本工序基准值 ' +
        rounded(p.benchmark, 3) +
        ' × 年度因子 ' +
        config.rules.phaseFactors[input.year] +
        ' = ' +
        rounded(p.sefa);
    for (const x of p.purchases || []) {
      const info = { cn: x.cn, name: config.products.find((a) => a.cn === x.cn)?.name, country: x.country };
      d.buy.push({ ...info, process, amount: x.quantity, rateBasis: x.basis === 'default' ? '默认值' : '实际值' });
      if (x.basis === 'default') d.defaults.push({ ...info, value: x.see });
      else
        d.actuals.push({
          ...info,
          direct: x.see,
          year: d.period,
          period: x.period || d.period,
          basis: x.period ? '实际生产时间' : '默认报告期',
          ...(x.sourceFacility ? { sourceFacility: x.sourceFacility } : {}),
          ...(batchInputs || x.sourceFacility || x.period ? { process, batchAmount: x.quantity } : {}),
        });
    }
  }
  d.total = sum(d.sources, 'emissions');
  d.output = sum(d.goods, 'amount');
  d.purchasedTotal = sum(d.buy, 'amount');
  d.topGoods = rankShares(d.goods);
  const energies = new Map();
  for (const r of d.sources)
    if (r.energy > 0) energies.set(r.name, dec(energies.get(r.name)).plus(r.energy).toFixed());
  d.fuels = rankShares([...energies].map(([name, amount]) => ({ name, amount })));
  if (d.sources.some((r) => r.name === '阳极炭' && +r.emissions > 0))
    d.materials = [{ name: '阳极炭', share: '100.000' }];
  if (d.sources.some((r) => r.name === '外购热力')) d.heat = '是';
  d.formula = '【自动】' + logic(d);
  return recalculate(d);
}
const f = (key, label, kind = 'text', hint = '', optional = false) => ({ key, label, kind, hint, optional });
const num = (key, label, unit = '', optional = false) => f(key, label, 'num', unit, optional);
const pct = (key, label, optional = false) => f(key, label, 'pct', '%', optional);
const yes = (key, label) => f(key, label, ['是', '否']);
const applies = (key, label) => f(key, label, ['适用', '不适用']);
const note = (key, label, hint = '无对应情况可留空') => f(key, label, 'memo', hint, true);
const cn = f('cn', 'CN 编码', 'cn', '8 位数字，可输入产品名查找铝产品');
const name = f('name', '名称'),
  processField = f('process', '生产工艺', 'process', '与工艺清单一致');
// The supplied default table uses some older country names and truncated cells.
const defaultAliases = new Map([
  ['Bolivia, Plurinational State of', 'Bolivia'],
  ['Korea, Republic of', 'Korea, Republic of (South Korea'],
  ['Syrian Arab Republic', 'Syria'],
  ['Vietnam', 'Viet Nam'],
]);
export function matchDefault(config, cn, country, period) {
  const names = [country, defaultAliases.get(country)].filter(Boolean);
  for (const name of names) {
    const found = config.defaults.find((x) => x.cn === cn && x.country === name && +x.year === +period);
    if (found) return found;
  }
}
// The V3 base column is a reference for the supplied 2025 trial, not a published annual rate.
export function baseReference(config, cn, country) {
  const row = matchDefault(config, cn, country, 2026);
  return row?.base != null && row.source?.includes('默认值（铝产品）V3') ? row : undefined;
}
const country = f('country', '原产国', 'country', '输入代码或国家名');
const amount = num('amount', '用量', 't'),
  source = f('name', '来源名称', 'text', '如公共电网');
const mwh = num('electricity', '耗电量', 'MWh'),
  factor = num('factor', '电力排放因子', 'tCO₂e/MWh');
const intensity = num('direct', '特定直接嵌入排放', 'tCO₂e/功能单位');
const origin = [cn, name, country];
const params = {
  铝制品: [
    pct('scrap', '废铝使用占比', true),
    pct('treated', '预处理废铝占比', true),
    pct('other', '非铝元素总含量', true),
  ],
  钢铁: [
    f('reducer', '主要还原剂'),
    ...['锰', '铬', '镍', '其他合金元素', '废钢使用', '预处理废钢'].map((x) => pct(x, x + '占比')),
  ],
  水泥: [pct('clinker', '熟料 / 水泥质量比')],
  化肥: ['纯度', '含氮量', '硝态氮', '铵态氮', '尿素态氮', '其他形态氮'].map((x) => pct(x, x)),
};
export const criteria = ['5(a) 购电协议', '5(b) 无物理网络拥塞（适用时）', '5(d) 跨境输电容量与时段匹配'];
export const gasTypes = ['设施自产并自用废煤气', '其他设施进口废煤气', '其他设施出口废煤气'];
export const switches = {
  balance: 'hasBalance',
  ownFacility: 'hasOwnFacility',
  own: 'hasOwn',
  defaults: 'hasDefaults',
  actuals: 'hasActuals',
  periods: 'hasPeriods',
  multiple: 'hasMultiple',
  usedPrecursors: 'hasUsedPrecursors',
  origins: 'hasOrigins',
  routeOutput: 'hasRouteOutput',
};
const switchKey = new Map(Object.entries(switches).map(([k, v]) => [v, k]));
const choices = (key) => (['ownFacility', 'own'].includes(key) ? ['适用', '不适用'] : ['有', '无']);
// Older reports only stored detail rows. Preserve those rows on edit and export.
export function selected(d, field) {
  const key = switchKey.get(field);
  return d[field] ?? (key ? choices(key)[d[key]?.length ? 0 : 1] : undefined);
}
export const isTonne = (unit) => ['t', '吨', 'tonne', 'tonnes'].includes(unit);
export function productList(d) {
  return (d.goods || []).map(({ cn, name, amount, unit, process }) => {
    const p = process
      ? d.processes.find((x) => x.process === process)
      : d.processes.length === 1
        ? d.processes[0]
        : null;
    return { cn, name, amount, unit, process: process || p?.process || '', route: p?.route || '' };
  });
}
export function outputReady(rows) {
  return Boolean(rows?.length && rows.every((x) => valid(x.amount) && dec(x.amount).gt(0)));
}
export function layout(d) {
  const full = d.type === types[0],
    steps = [];
  let sections;
  function step(title) {
    sections = [];
    steps.push({ title, sections });
  }
  function block(title, fields, help = '') {
    sections.push({ title, fields: () => fields, help });
  }
  function rows(key, title, fields, min = 0, max = Infinity, help = '') {
    sections.push({ key, title, fields: typeof fields === 'function' ? fields : () => fields, min, max, help });
  }
  function conditional(key, title, fields, help = '') {
    const flag = switches[key],
      options = choices(key);
    block(title, [f(flag, title.split(' · ')[1], options)]);
    if (selected(d, flag) === options[0]) rows(key, title + '明细', fields, 1, Infinity, help);
  }
  const when = (key, label, fields, app = false) =>
    block(label, [
      app ? applies(key, '是否适用') : yes(key, label),
      ...(d[key] === (app ? '适用' : '是') ? fields : []),
    ]);
  step('主体与设施');
  block('报告信息', [
    f('type', '报告类型', types),
    f('industry', '所属行业', Object.keys(routes)),
    f('period', '报告期', 'year', '报告年份，如 2026'),
    f('author', '填报人', 'text', '姓名或内部工号'),
    f('contact', '联系方式', 'text', '电话或邮箱', true),
  ]);
  block(full ? '1 · 运营商与设施识别' : '1–2 · 运营商与设施识别', [
    f('operator', '运营商名称'),
    f('registration', '企业或经营活动注册号', 'text', '如统一社会信用代码'),
    f('address', '运营商完整英文地址', 'address', '18 Lake Road, Guangzhou, China'),
    f('facility', '设施名称'),
    f('registry', 'CBAM 唯一设施识别码'),
    f('locode', 'UN/LOCODE', 'locode', '如 CNCAN'),
    f('siteAddress', '设施完整英文地址', 'address', '20 Lake Road, Guangzhou, China'),
    f('lat', '主要排放源纬度', 'lat', '−90 至 90'),
    f('lon', '主要排放源经度', 'lon', '−180 至 180'),
  ]);
  step(full ? '监测计划' : '生产工艺');
  rows(
    'processes',
    full ? '2a · CBAM 生产工艺与路线' : '3 · 生产工艺与对应产品',
    [
      f('process', '生产工艺', 'text', '可直接输入，如挤压或 Aluminum products'),
      f('route', '工艺路线', 'route', '选择行业路线或自定义'),
      ...(!full ? [num('direct', '工艺直接排放', 'tCO₂e')] : []),
    ],
    1,
  );
  if (full) {
    block('2b · 非 CBAM 工艺', [f('noOther', '工艺清单', 'memo', '逐行填写，无则填无')]);
    const top = '最多五项，按占比从高到低填写。无相关来源可留空。';
    rows(
      'topGoods',
      '2c · 重点产品',
      [f('process', '生产工艺', 'process', '可从第 2a 题选择，也可直接填写'), cn, name, pct('share', '质量占比')],
      1,
      5,
      '填写质量占比最高的前五项。可先输入 8 位 CN 编码，再到第 15 题补充产品数据。',
    );
    rows('fuels', '2d · 重点燃料', [name, pct('share', '能量占比', true)], 0, 5, top);
    rows('materials', '2e · 工艺排放重点材料', [name, pct('share', '排放量占比', true)], 0, 5, top);
    when('continuous', '2f · 是否采用连续排放测量', [f('gases', '适用温室气体', 'text', '如 CO₂、N₂O')]);
    if (d.continuous === '是')
      rows(
        'largest',
        '最大排放源',
        [name, num('total', '排放量', 'tCO₂e', true)],
        1,
        5,
        '按排放量列出前五项，不足五项列出全部。',
      );
  }
  when('zero', full ? '2g · 是否使用零税率燃料' : '8 · 是否使用零税率燃料', [f('proof', '证明方式', 'memo')]);
  when('heat', full ? '2h · 是否进出口热量' : '7 · 是否进出口热量', [f('heatSite', '对应设施名称及识别码')]);
  step('能源来源');
  if (full) {
    when('grid', '3 · 是否从不同来源消耗电力', []);
    if (d.grid === '是')
      rows('supply', '外购电力来源', [source, { ...mwh, optional: true }, f('supplier', '供应商'), country], 1);
  }
  when('power', full ? '4 · 是否在设施内生产电力' : '11 · 是否在设施内生产电力', [
    f('attributes', '自产电力属性', 'checks', ['热电联产', '独立发电', '化石来源', '可再生来源', '系统边界外输']),
  ]);
  when(
    'gas',
    full ? '5 · 是否生产、使用或进出口废煤气' : '9 · 是否涉及废煤气',
    full
      ? [
          f('gasKinds', '废煤气使用情况', 'checks', gasTypes),
          ...(gasTypes.slice(1).some((t) => d.gasKinds?.includes?.(t)) || (!d.gasKinds && d.gasSite)
            ? [f('gasSite', '设施识别信息', 'text', '填写相关设施名称或识别码')]
            : []),
        ]
      : [],
  );
  when('transfer', full ? '6 · 是否涉及 CO₂ 转移' : '10 · 是否涉及 CO₂ 捕集或转移', [
    f('recipient', '接收方名称及识别信息'),
    f('recipientContact', '接收方联系方式'),
  ]);
  step('排放总量');
  const indirect = (d.goods || []).some((r) => r.annex === '否');
  block(
    full ? '7 · 设施排放总量' : '5–6 · 设施排放总量',
    [
      num('total', '设施直接排放总量', 'tCO₂e'),
      ...(indirect ? [num('indirect', '设施间接排放总量', 'tCO₂e')] : []),
    ],
    '填写整个报告期的设施排放，不含外购前体排放及免费分配扣减。' +
      (full ? '第 7 题独立填报，不随第 29、30 题的计算结果变化。' : ''),
  );
  if (full) {
    when('recent', '8 · 新建设施监测时长', [f('months', '监测月份数', 'months', '1 至 12')], true);
    when('consumption', '9 · 附件 I 非附件 II 产品总耗电量', [num('allPower', '总耗电量', 'MWh')], true);
    when('used', '10 · 上述产品生产耗电量', [num('usedPower', '生产耗电量', 'MWh')], true);
    when('plant', '11 · 对应电力设施', [f('powerSite', '设施名称及识别码')], true);
    when('factors', '12 · 分来源电力排放因子', [], true);
    if (d.factors === '适用')
      rows('electricFactors', '电力排放因子明细', [source, country, { ...mwh, optional: true }, factor], 1);
  }
  step('产品与前体');
  block(full ? '13–14 · 产品产量' : '3 · 产品产量', [
    num('output', 'CBAM 产品总产量', '按统一功能单位合计'),
    ...(full ? [f('nonGoods', '非 CBAM 产品及分工艺产量', 'memo', '无则填无', true)] : []),
  ]);
  rows(
    'goods',
    full ? '15、35 · 产品嵌入排放与行业参数' : '4 · 产品嵌入排放与免费分配',
    (r) => [
      { ...processField, optional: true },
      cn,
      name,
      f('unit', '功能单位', 'text', '如 t 或 MWh'),
      num('amount', '本工艺产量', '功能单位'),
      intensity,
      ...(full
        ? [
            applies('composition', '组分排放'),
            ...(r.composition === '适用' ? [f('components', '组分及排放明细', 'memo')] : []),
            f('quality', '数据质量', ['监测确定', '默认值', '混合']),
          ]
        : [
            num('free', '特定嵌入免费分配额', 'tCO₂e/功能单位'),
            yes('confirmed', '确认使用适用的 CBAM 基准值'),
            f('freeMethod', '免费分配计算方法'),
          ]),
      pct('share', '默认值排放占比'),
      yes('annex', '是否属于附件 II'),
      ...(r.annex === '否'
        ? [
            pct('realShare', '间接排放实际值份额'),
            pct('defaultShare', '间接排放默认值份额'),
            ...(Number(r.realShare) > 0 ? [yes('verified', '已满足实际值标准并提交证据')] : []),
            num('indirect', '特定间接嵌入排放', 'tCO₂e/功能单位'),
          ]
        : []),
      ...(full
        ? [
            ...(params[d.industry] || []),
            note('industryValues', '35 · 行业特定参数取值', '按产品填写参数名称、取值和单位'),
          ]
        : []),
    ],
    1,
    Infinity,
    '按生产路线分别填写。同一报告请统一产量单位。' + (full ? '可在第 35 题补充行业特定参数。' : ''),
  );
  when('imported', '是否涉及进口至欧盟关境的电力', [
    yes('connection', '满足 5(b) 直连要求或不适用'),
    yes('standard', '满足 5(c) 标准且已提交证据'),
    f('addendum', '申报人附录提交说明'),
    num('importFactor', '进口电力排放因子', 'tCO₂e/MWh'),
  ]);
  if (full) {
    conditional('ownFacility', '18 · 设施自产自用前体数量', [cn, name, amount]);
    conditional('own', '19 · 各工艺使用的自产前体数量', [
      processField,
      cn,
      name,
      amount,
      f('allocation', '上游分摊比例', 'pct', '%', true),
      num('assigned', '分摊排放量', 'tCO₂e', true),
    ]);
    block('20 · 外购前体合计', [num('purchasedTotal', '外购前体使用总量', 't')]);
    rows(
      'buy',
      '21 · 分工艺外购前体',
      [
        processField,
        ...origin,
        amount,
        f('rateBasis', '前体取值方式', ['默认值', '实际值'], '留空时按 CN 编码和原产国自动匹配', true),
      ],
      0,
      Infinity,
      '默认值和实际值请分行填写。实际值可填同一工艺、CN 编码和原产国的用量合计，再在第 23 题分批填写，也可逐批带入第 23 题。',
    );
  }
  const precursorRows = full
    ? conditional
    : (key, title, fields, help) => rows(key, title, fields, 0, Infinity, help);
  precursorRows(
    'defaults',
    full ? '22 · 默认值前体' : '12 · 默认值前体',
    [...origin, num('value', '适用默认值', 'tCO₂e/t')],
    '按 CN 编码、原产国和报告期匹配年度默认值。免费配额基准值单独用于免费分配计算。',
  );
  precursorRows(
    'actuals',
    full ? '23 · 实际值前体' : '13 · 实际值前体',
    [
      ...origin,
      f('sourceFacility', '来源生产设施', 'text', '同一设施请统一填写名称或识别码', true),
      f('period', '前体报告期', 'year'),
      f('basis', '报告期依据', ['默认报告期', '实际生产时间']),
      f('year', '使用年份', 'year'),
      { ...processField, optional: true, hint: '仅有一个对应工艺时可自动匹配' },
      num('batchAmount', '批次用量', 't', true),
      intensity,
      ...(indirect ? [num('indirect', '特定间接嵌入排放', 'tCO₂e/t')] : []),
    ],
    full
      ? '每批填写报告期、用量和实际值。不同生产设施请分别填写名称或识别码。批次用量须与第 21 题对应的工艺、编码和原产国实际值用量一致。跨期和多设施加权结果自动带入第 24、25 题。'
      : '同一前体有不同实际值时，每批填写用量和特定直接嵌入排放。同步报告的批次请在完整报告中修改。',
  );
  for (const [key, label] of [
    ['periods', full ? '24 · 跨期前体' : '14 · 跨期前体'],
    ['multiple', full ? '25 · 多来源前体' : '15 · 多来源前体'],
  ])
    precursorRows(key, label, [
      cn,
      ...(key === 'multiple'
        ? [
            f('scope', '来源范围', sourceMethods, '使用指定设施或子集时须有可核验的分工艺用料记录', true),
            { ...processField, optional: true },
            note('evidence', '设施选用依据', '请填写可供核查的用料凭证或台账编号'),
          ]
        : []),
      f('details', '来源、期间与加权方法', 'memo'),
      num('weightQty', '加权用量合计', 't', true),
      num('weightEmissions', '直接排放合计', 'tCO₂e', true),
      intensity,
      ...(indirect ? [num('indirect', '特定间接嵌入排放', 'tCO₂e/t')] : []),
    ]);
  if (full) {
    rows('electricityByProcess', '26 · 分工艺耗电量', [processField, mwh]);
    conditional(
      'usedPrecursors',
      '27 · 设施生产并在各工艺使用的前体数量',
      [processField, cn, name, amount],
      '不包括依照第 4 条在生产工艺中生产的前体。本题单独填报。',
    );
  }
  precursorRows('origins', full ? '28 · 前体来源设施' : '16 · 前体来源设施', [
    cn,
    f('operator', '运营商'),
    f('facility', '来源设施'),
    f('registry', '设施识别码', 'text', '如适用', true),
    f('period', '适用报告期', 'year'),
  ]);
  if (full) {
    step('核算明细');
    rows(
      'sources',
      '16、30 · 排放源与活动水平',
      (r) => [
        processField,
        f('name', '排放源名称'),
        f('method', '核算方法', ['计算法', '测量法', '其他方法']),
        num('activity', '活动数据'),
        f('unit', '活动单位', 'text', '如 TJ'),
        ...(r.method === '计算法' ? [num('factor', '核算系数', 'tCO₂e/活动单位')] : []),
        note('detail', '核算系数来源及分项计算', '如热值、排放因子和氧化率'),
        num('emissions', '排放量', 'tCO₂e'),
        num('allocated', '归属直接排放', 'tCO₂e'),
        ...(indirect ? [num('indirect', '归属间接排放', 'tCO₂e')] : []),
      ],
      1,
      Infinity,
      '同一工艺可添加多条源流。按活动数据乘以核算系数核对每条排放量，再按工艺合计归属排放。',
    );
    block('16 · 其他信息', [
      num('received', '接收封存量', 'tCO₂', true),
      num('sent', '转移封存量', 'tCO₂', true),
      note('gaps', '数据缺口与估算说明'),
    ]);
    conditional('balance', '17 · 能量平衡', [
      processField,
      f('energy', '能量类型', ['可计量热量 GJ', '废煤气 GJ', '电力 MWh']),
      ...['进口', '生产', '消耗', '出口'].map((x) => num(x, x)),
    ]);
    block('29 · 排放计算逻辑', [
      f('formula', '直接与间接排放计算公式及过程', 'memo', '可从上方排放源生成后补充说明'),
    ]);
    when('actual', '32 · 实际值电力排放因子', [num('actualFactor', '实际值排放因子', 'tCO₂e/MWh')], true);
    when('ppa', '33 · 购电协议排放因子', [num('ppaFactor', '协议排放因子', 'tCO₂e/MWh')], true);
    conditional(
      'routeOutput',
      '34 · 分生产工艺路线产品数量',
      (r) => [
        processField,
        f('route', '生产工艺路线', 'route'),
        cn,
        f('unit', 'CN 功能单位', 'text', '与第 31 题对应产品一致'),
        num('amount', '34(a) 产品数量', '功能单位'),
        ...(r.unit && !isTonne(r.unit)
          ? [f('altUnit', '34(b) 第 4 条功能单位'), num('altAmount', '34(b) 按功能单位生产的数量', '功能单位')]
          : []),
      ],
      '按第 31 题清单分路线填写，各 CN 编码的数量合计应与清单一致。功能单位为吨时无需填写 34(b)。',
    );
  }
  if (d.imported === '是' && full) {
    step('进口电力附录');
    rows(
      'annexes',
      '1.1.1 · 申报人专用附录',
      [
        f('eori', 'EORI 编号', 'eori', '两位国家代码及编号'),
        f('clauses', '符合的实际值条款', 'checks', criteria),
        f('evidence', '向核查方提交证据情况', 'memo'),
        num('quantity', '合规进口电量', 'MWh'),
      ],
      1,
      Infinity,
      '每位申报人独立填写，附录单独导出。',
    );
  }
  return steps;
}
// One shared projection for storage, validation, reuse and export. Never serialize hidden answers.
export function project(d, keepShared = true) {
  const out = {};
  function copy(fields, row) {
    const obj = {};
    for (const { key } of fields) {
      const value = selected(row, key);
      if (value != null) obj[key] = typeof value === 'string' ? value.trim() : value;
    }
    return obj;
  }
  for (const step of layout(d))
    for (const b of step.sections) {
      if (!b.key) Object.assign(out, copy(b.fields(), d));
      else out[b.key] = (d[b.key] || []).map((row) => copy(b.fields(row), row));
    }
  if (d.demo === '是') out.demo = '是';
  if (typeof d.reviewSummary === 'string' && d.reviewSummary.trim())
    out.reviewSummary = d.reviewSummary.trim().slice(0, 400);
  if (keepShared && d.type === types[1] && d.syncSource?.type === types[1]) {
    out.syncSource = project(d.syncSource, false);
    if (typeof d.syncId === 'string') out.syncId = d.syncId;
  }
  if (keepShared && !out.syncSource) {
    out.goods.forEach((r, i) => {
      for (const k of ['allocatedTotal', 'defaultTotal']) {
        const value = d.goods[i][k];
        if (typeof value === 'string' || typeof value === 'number') r[k] = String(value).trim();
      }
    });
  }
  if (keepShared && d.type === types[0]) {
    out.goods.forEach((r, i) => {
      for (const k of ['free', 'confirmed', 'freeMethod']) if (d.goods[i][k] != null) r[k] = d.goods[i][k];
    });
  }
  return out;
}
// Only editable records are recalculated. Historical Word exports read the stored projection.
export const metricDetails = (raw) => productMetrics(project(raw));
export function recalculate(raw) {
  const visible = project(raw);
  const batches = actualBatches(visible),
    schedules = batchSchedules(visible, batches);
  const metrics = productMetrics(visible, batches, schedules);
  const goods = raw.goods.map((row, i) => {
    const metric = metrics[i];
    const next = { ...row, direct: metric.direct ?? '', share: metric.share ?? '' };
    if (raw.type === types[0]) next.quality = metric.quality ?? '';
    if (!metric.split && (metric.direct || raw.syncSource)) {
      delete next.allocatedTotal;
      delete next.defaultTotal;
    }
    return next;
  });
  const next = { ...raw, goods };
  if (!visible.syncSource) {
    for (const key of ['periods', 'multiple']) {
      const rows = schedules[key];
      const old = visible[key] || [];
      const flag = switches[key];
      // Retain manual entries for legacy records lacking the original batches.
      // Always replace auto rows, even if an edit just removed the last source.
      if (!rows.length && !old.some((r) => r.weightQty != null)) continue;
      const kept = old.filter((r) => r.cn && r.weightQty == null && !rows.some((x) => x.cn === r.cn));
      if (key === 'multiple') {
        for (const r of rows) {
          if (r.scope !== sourceMethods[1]) continue;
          const live = raw.multiple?.find((x) => x.cn === r.cn && x.process === r.process && x.scope === r.scope);
          if (typeof live?.evidence === 'string') r.evidence = live.evidence;
        }
      }
      // A temporarily incomplete edit must not silently switch an evidenced
      // subset to all suppliers. Clear its numbers while retaining the choice.
      const paused =
        key !== 'multiple'
          ? []
          : old
              .filter(
                (r) =>
                  r.weightQty != null &&
                  r.scope === sourceMethods[1] &&
                  !rows.some((x) => x.cn === r.cn) &&
                  (schedules.issues.some((x) => x.cn === r.cn) || batches.some((x) => x.cn === r.cn && x.issue)),
              )
              .map(({ cn, scope, process, evidence }) => ({
                cn,
                scope,
                process,
                evidence,
                weightQty: '',
                weightEmissions: '',
                details: '请先核对实际值批次。',
                direct: '',
              }));
      next[key] = [...rows, ...paused, ...kept];
      if (visible.type === types[0]) next[flag] = next[key].length ? '有' : '无';
    }
  }
  return next;
}
// Linked summaries retain the common fields and the local source id, never private source rows.
export function linkedSummary(d, previous = null, sourceId = '') {
  const next = summaryOf(d, false);
  if (
    previous?.type === types[1] &&
    previous.period === next.period &&
    previous.industry === next.industry &&
    previous.registry === next.registry &&
    previous.registration === next.registration
  ) {
    const matches = (a, b) =>
      ['process', 'cn', 'name', 'unit'].every((k) => String(a[k] ?? '') === String(b[k] ?? ''));
    for (const row of next.goods) {
      const candidates = previous.goods.filter((x) => matches(row, x));
      if (candidates.length !== 1) continue;
      const old = candidates[0];
      if (old.free != null && (row.free == null || String(old.free) === String(row.free))) {
        row.free = old.free;
        row.freeMethod = old.freeMethod;
        row.confirmed = old.confirmed;
      }
    }
  }
  if (sourceId) next.syncId = sourceId;
  next.syncSource = project(next, false);
  return next;
}
export function summaryOf(input, keepBasis = true) {
  const d = recalculate(project({ ...input, type: types[0] }));
  assignBatchProcesses(d);
  const processes = d.processes.map((p) => ({
    ...p,
    direct: sum(
      (d.sources || []).filter((x) => x.process === p.process),
      'allocated',
    ),
  }));
  const next = project(
    { ...d, type: types[1], processes, reviewSummary: undefined, syncSource: undefined },
    false,
  );
  // An unlinked summary has no source ledger. Retain just the aggregate inputs
  // needed for recomputation, outside the Word/AI projection.
  if (keepBasis) {
    const totals = productMetrics(d);
    next.goods.forEach((row, i) => {
      const m = totals[i];
      if (m.total && (m.split || d.defaults?.length || d.actuals?.length || d.own?.length)) {
        row.allocatedTotal = m.total;
        row.defaultTotal = m.defaults;
      }
    });
  }
  return next;
}
const valid = (v) =>
  /^-?(?:\d+\.?\d*|\.\d+)$/.test(String(v).trim()) && Number.isFinite(Number(v)) && String(v).length < 40;
const dec = (x) => new Decimal(valid(x) ? String(x).trim() : '0');
export const sum = (rows, key) => rows.reduce((s, r) => s.plus(dec(r[key])), dec(0)).toFixed();
export const rounded = (x, places = 5) => dec(x).toFixed(places, Decimal.ROUND_HALF_UP);
export const productValue = (r) => dec(r.activity).times(dec(r.factor)).toFixed(5, Decimal.ROUND_HALF_UP);
// Allocate the residual thousandths to the largest fractional remainders.
// Rank across all products before selecting the five requested by the form.
export function rankShares(rows) {
  const total = dec(sum(rows, 'amount'));
  if (!total.gt(0) || rows.some((r) => dec(r.amount).lt(0))) return [];
  const values = rows.map((r, i) => {
    const exact = dec(r.amount).times(100000).div(total),
      base = exact.toDecimalPlaces(0, Decimal.ROUND_DOWN);
    return { r, i, n: base.toNumber(), rest: exact.minus(base) };
  });
  let left = 100000 - values.reduce((n, x) => n + x.n, 0);
  values.sort((a, b) => b.rest.cmp(a.rest) || a.i - b.i);
  for (const v of values) if (left-- > 0) v.n++;
  return values
    .sort((a, b) => dec(b.r.amount).cmp(a.r.amount) || a.i - b.i)
    .slice(0, 5)
    .map(({ r, n }) => ({ cn: r.cn, name: r.name, process: r.process, share: (n / 1000).toFixed(3) }));
}
// A composite coefficient may include unit conversion and oxidation. Do not
// round a small converted coefficient to zero or change the computed emissions.
export function coefficient(v) {
  return valid(v) && dec(v).eq(dec(rounded(v, 3))) ? rounded(v, 3) : v;
}
export function logic(d, legacy = false, previous = false) {
  return (
    (d.sources || [])
      .map((r) =>
        [
          r.process,
          r.name,
          ...(!legacy && !previous && r.detail ? [String(r.detail).trim() + '，'] : []),
          r.method === '计算法'
            ? r.activity +
              ' ' +
              r.unit +
              ' × ' +
              (legacy ? r.factor : coefficient(r.factor)) +
              ' = ' +
              productValue(r)
            : r.method + ' ' + (legacy ? r.emissions : rounded(r.emissions)),
          'tCO₂e，归属 ' +
            (legacy ? r.allocated : rounded(r.allocated)) +
            ' tCO₂e' +
            (r.indirect != null && (legacy || (d.goods || []).some((g) => g.annex === '否'))
              ? '，间接 ' + (legacy ? r.indirect : rounded(r.indirect)) + ' tCO₂e'
              : ''),
        ].join(' '),
      )
      .join('\n') +
    (!legacy && !previous
      ? processTotals(d)
          .map(
            (x) =>
              '\n' +
              x.process +
              '（' +
              x.count +
              ' 条源流）归属直接排放 ' +
              x.direct +
              ' tCO₂e' +
              ((d.goods || []).some((g) => g.annex === '否') ? '，归属间接排放 ' + x.indirect + ' tCO₂e' : '') +
              '。',
          )
          .join('')
      : '') +
    '\n直接排放合计 ' +
    rounded(sum(d.sources || [], 'emissions')) +
    ' tCO₂e。' +
    (!legacy && (d.goods || []).some((g) => g.annex === '否')
      ? '\n间接排放合计 ' + rounded(sum(d.sources || [], 'indirect')) + ' tCO₂e。'
      : '') +
    (d.own || [])
      .filter((x) => x.assigned != null && x.assigned !== '')
      .map(
        (x) =>
          '\n' +
          x.process +
          ' 投入 ' +
          x.name +
          ' ' +
          x.amount +
          ' t，分摊比例 ' +
          x.allocation +
          '%，分摊排放量 ' +
          rounded(x.assigned) +
          ' tCO₂e。',
      )
      .join('') +
    (!legacy && d.buy?.length ? '\n外购前体投入量合计 ' + sum(d.buy, 'amount') + ' t。' : '') +
    (d.own?.length ? '单位直接嵌入排放 =（本工序排放 + 前体嵌入排放）÷ 产品产量。' : '')
  );
}
export const pathOf = (b, i, k) => [b.key || 'main', i, k].join('-');
export function inspect(raw, config) {
  const d = { ...Object.fromEntries(Object.keys(switches).map((k) => [k, []])), ...project(raw) },
    metrics = productMetrics(d),
    issues = [],
    steps = layout(d),
    paths = new Map();
  function raise(key, message, warn = false, i = 0, group = 'main') {
    const id = [group, i, key].join('-'),
      place = paths.get(id);
    if (place) issues.push({ ...place, id, message, warn });
  }
  for (const [s, step] of steps.entries())
    for (const b of step.sections) {
      const list = b.key ? d[b.key] : [d];
      if (b.key && (list.length < b.min || list.length > b.max))
        issues.push({
          s,
          id: 'add-' + b.key,
          label: b.title,
          message: list.length < b.min ? '请补充至少一行明细' : '最多填写 ' + b.max + ' 项',
          warn: false,
        });
      for (const [i, r] of list.entries())
        for (const field of b.fields(r)) {
          const { key, kind, label, optional, hint } = field,
            v = r[key];
          paths.set(pathOf(b, i, key), {
            s,
            label: b.title + (b.key ? ' 第 ' + (i + 1) + ' 行' : '') + ' · ' + label,
          });
          const bad = (msg, warn = false) => raise(key, msg, warn, i, b.key || 'main');
          if (b.key === 'buy' && key === 'rateBasis' && +r.amount > 0 && purchaseRates(d, r).ambiguous) {
            bad('同一 CN 和原产国有两种取值方式，请为本行选择默认值或实际值。');
            continue;
          }
          if (v == null || v === '' || (Array.isArray(v) && !v.length)) {
            if (b.key === 'goods' && ['direct', 'share', 'quality'].includes(key) && metrics[i].reason) {
              if (key === 'direct') bad(metrics[i].reason);
            } else if (!optional) bad('请填写或选择' + label);
            continue;
          }
          if (Array.isArray(kind) && !kind.includes(v)) bad('请选择列表中的值');
          if (kind === 'checks') {
            if (!Array.isArray(v) || v.some((x) => !hint.includes(x))) bad('请重新勾选');
            else if (key === 'clauses' && (!v.includes(criteria[0]) || !v.includes(criteria[2])))
              bad('请确认 5(a) 与 5(d) 条款');
          } else if (!['number', 'string'].includes(typeof v)) bad('字段格式无效');
          if (['num', 'pct', 'lat', 'lon', 'months'].includes(kind)) {
            if (!valid(v)) bad('请输入有限十进制数');
            else if (kind === 'lat' || kind === 'lon') {
              if (Math.abs(+v) > (kind === 'lat' ? 90 : 180)) bad('允许范围 ' + hint);
            } else if (kind === 'months') {
              if (!Number.isInteger(+v) || +v < 1 || +v > 12) bad('月份数为 1–12 的整数');
            } else if (+v < 0 || (kind === 'pct' && +v > 100))
              bad(kind === 'pct' ? '百分比须在 0–100 之间' : '不得为负数');
          }
          if (kind === 'year' && !/^[12]\d{3}$/.test(v)) bad('请填写四位年份');
          if (kind === 'country' && /^[A-Za-z]{2}$/.test(v)) bad('请从下拉列表选择完整国家名称');
          if (kind === 'address' && (!/[A-Za-z]/.test(v) || /[^\x20-\x7e\u00c0-\u024f]/.test(v)))
            bad('请用英文填写完整地址');
          if (kind === 'cn' && !/^\d{8}$/.test(v)) bad('请填写八位 CN 编码');
          if (kind === 'locode' && !/^[A-Z]{2}[A-Z2-9]{3}$/.test(v)) bad('请填写五位 UN/LOCODE，如 CNCAN');
          if (kind === 'eori' && !/^[A-Z]{2}[A-Z0-9]{1,15}$/.test(v))
            bad('请输入两位国家代码及 1–15 位字母或数字');
          if (kind === 'process' && b.key !== 'topGoods' && !d.processes.some((p) => p.process === v))
            bad('请使用' + (d.type === types[0] ? '第 2a 题' : '第 3 题') + '工艺清单中已有的工艺');
          if (['verified', 'connection', 'standard', 'confirmed'].includes(key) && v === '否')
            bad('请核实适用条件与证明后再提交');
        }
    }
  for (const { issue } of actualBatches(d)) {
    if (issue) raise(issue.key, issue.message, false, issue.index, 'actuals');
  }
  for (const [index, r] of d.actuals.entries()) {
    if (!r.cn || r.sourceFacility || d.actuals.some((x) => x.cn === r.cn && x.sourceFacility)) continue;
    const archive = (d.origins || []).filter((x) => x.cn === r.cn);
    const facilities = new Set(archive.map((x) => x.registry || x.facility).filter(Boolean));
    if (facilities.size > 1)
      raise(
        'sourceFacility',
        '来源档案包含多家设施，请为该批次选择对应的设施名称或识别码。',
        false,
        index,
        'actuals',
      );
    else if (
      index === d.actuals.findIndex((x) => x.cn === r.cn) &&
      d.periods.some((x) => x.cn === r.cn && x.weightQty)
    )
      raise(
        'sourceFacility',
        '未标注来源时，同一原产国下的跨期批次按同一设施处理，请核实。',
        true,
        index,
        'actuals',
      );
  }
  for (const issue of batchSchedules(d).issues) {
    if (!issues.some((x) => x.id === 'actuals-' + issue.index + '-' + issue.key))
      raise(issue.key, issue.message, false, issue.index, 'actuals');
  }
  d.multiple.forEach((row, i) => {
    if (row.scope === sourceMethods[1] && !row.evidence)
      raise('evidence', '请填写该工艺仅使用指定设施或子集的用料依据', false, i, 'multiple');
  });
  if (d.type === types[1] && d.syncSource) {
    const ref = d.syncSource;
    for (const [s, step] of steps.entries())
      for (const b of step.sections) {
        const rows = b.key ? d[b.key] : [d],
          other = b.key ? ref[b.key] || [] : [ref];
        if (b.key && rows.length !== other.length) {
          issues.push({
            s,
            id: 'add-' + b.key,
            label: b.title,
            message: '明细行数与同步时的完整报告不同，请重新同步或改为独立填报',
            warn: false,
          });
        }
        rows.forEach((r, i) => {
          if (!other[i]) return;
          for (const f of b.fields(r)) {
            const k = f.key,
              expected = other[i][k];
            if (expected == null || expected === '') {
              if (
                (['periods', 'multiple'].includes(b.key) ||
                  (b.key === 'actuals' && ['process', 'batchAmount', 'sourceFacility'].includes(k))) &&
                r[k] != null &&
                r[k] !== ''
              )
                raise(k, '请在完整报告中调整批次后重新同步', false, i, b.key);
              continue;
            }
            if (['author', 'free', 'confirmed', 'freeMethod'].includes(k)) continue;
            const same = ['num', 'pct', 'lat', 'lon'].includes(f.kind)
              ? valid(r[k]) && equal(r[k], expected)
              : Array.isArray(expected)
                ? JSON.stringify([...expected].sort()) === JSON.stringify([...(r[k] || [])].sort())
                : String(r[k]) === String(expected);
            if (!same)
              raise(k, '与同步时的完整报告不一致，请恢复原值、重新同步或改为独立填报', false, i, b.key || 'main');
          }
        });
      }
  }
  const full = d.type === types[0];
  function equal(a, b) {
    return dec(a).eq(dec(b));
  }
  const check = (key, expected, label, precision = false) => {
    if (valid(d[key]) && !(precision ? rounded(d[key]) === rounded(expected) : equal(d[key], expected)))
      raise(key, '与' + label + '不一致，应为 ' + (precision ? rounded(expected) : expected));
  };
  if (outputReady(d.goods))
    check(
      'output',
      sum(d.goods, 'amount'),
      full ? '第 31 题产品清单合计（来自第 15 题各行产量）' : '第 4 题产品产量合计',
    );
  if (full) {
    // Q7 is the facility declaration. Q29 and Q30 cover attribution and may have a different boundary.
    check('indirect', sum(d.sources, 'indirect'), '归属间接排放合计', true);
    if (d.routeOutput.length) {
      const list = productList(d);
      const sameUnit = (a, b) => a === b || (isTonne(a) && isTonne(b));
      for (const [i, r] of d.routeOutput.entries()) {
        if (valid(r.amount) && !dec(r.amount).gt(0)) raise('amount', '产量须大于零', false, i, 'routeOutput');
        if (r.altUnit && isTonne(r.altUnit))
          raise('altUnit', '仅在功能单位不同于吨时填写', false, i, 'routeOutput');
        const process = d.processes.find((p) => p.process === r.process);
        if (process?.route && r.route && process.route !== r.route)
          raise('route', '请使用第 2a 题对应工艺的路线 ' + process.route, false, i, 'routeOutput');
        const matches = list.filter((g) => g.cn === r.cn);
        if (list.every((g) => g.cn) && r.cn && !matches.length)
          raise('cn', '此 CN 编码未列入第 31 题产品清单', false, i, 'routeOutput');
        if (matches.length && r.unit && !matches.some((g) => sameUnit(g.unit, r.unit)))
          raise('unit', '请使用第 31 题对应产品的功能单位 ' + matches[0].unit, false, i, 'routeOutput');
      }
      if (outputReady(list) && outputReady(d.routeOutput)) {
        for (const code of new Set(list.map((g) => g.cn).filter(Boolean))) {
          const rows = d.routeOutput.filter((x) => x.cn === code);
          const expected = sum(
              list.filter((g) => g.cn === code),
              'amount',
            ),
            actual = sum(rows, 'amount');
          if (!equal(expected, actual))
            raise(
              'amount',
              'CN ' + code + ' 各路线合计 ' + actual + '，第 31 题清单合计 ' + expected + '，请核对数量和路线',
              false,
              Math.max(0, d.routeOutput.indexOf(rows[0])),
              'routeOutput',
            );
        }
      }
    }
    if (d.buy.every((x) => valid(x.amount)))
      check('purchasedTotal', sum(d.buy, 'amount'), '第 21 题各工艺外购前体用量合计');
    if (
      d.electricFactors?.length &&
      d.electricFactors.every((r) => valid(r.electricity)) &&
      d.consumption === '适用'
    )
      check('allPower', sum(d.electricFactors, 'electricity'), '分来源耗电量');
    if (d.electricityByProcess?.length && d.used === '适用')
      check('usedPower', sum(d.electricityByProcess, 'electricity'), '分工艺耗电量');
    if (valid(d.usedPower) && valid(d.allPower) && dec(d.usedPower).gt(dec(d.allPower)))
      raise('usedPower', '生产耗电不能大于总耗电');
    if (d.factors === '适用' && d.grid === '是') {
      for (const [i, row] of d.electricFactors.entries()) {
        if (!d.supply.some((x) => x.name === row.name && x.country === row.country))
          raise('name', '与外购电力来源及原产国不一致，请核对两表来源', true, i, 'electricFactors');
      }
    }
    if (d.continuous === '是') {
      const measured = d.sources.filter((x) => x.method === '测量法');
      if (d.largest.length < Math.min(5, measured.length))
        raise('name', '请补全连续测量的主要排放源，最多五项', false, 0, 'largest');
      for (const [i, row] of d.largest.entries()) {
        const match = measured.filter((x) => x.name === row.name);
        if (match.length === 1 && valid(row.total) && rounded(match[0].emissions) !== rounded(row.total))
          raise('total', '与同名测量法排放源的排放量不一致', false, i, 'largest');
      }
    }
    if (
      typeof d.formula === 'string' &&
      d.formula.startsWith('【自动】') &&
      d.formula !== '【自动】' + logic(d).trim() &&
      d.formula !== '【自动】' + logic(d, false, true).trim() &&
      d.formula !== '【自动】' + logic(d, true).trim()
    )
      raise('formula', '排放源已变更，请重新生成计算过程');
    for (const [i, r] of d.sources.entries())
      if (
        r.method === '计算法' &&
        valid(r.factor) &&
        valid(r.activity) &&
        rounded(r.emissions) !== productValue(r)
      )
        raise('emissions', '活动数据 × 核算系数应为 ' + productValue(r), false, i, 'sources');
    for (const [i, r] of d.balance.entries())
      if (!equal(dec(r.进口).plus(dec(r.生产)).toFixed(), dec(r.消耗).plus(dec(r.出口)).toFixed()))
        raise('出口', '进口与生产之和须等于消耗与出口之和', false, i, 'balance');
    for (const group of ['topGoods', 'fuels', 'materials', 'largest']) {
      const key = group === 'largest' ? 'total' : 'share',
        list = d[group] || [];
      if (key === 'share' && +sum(list, key) > 100) raise(key, '占比合计不得超过 100%', false, 0, group);
      let last;
      list.forEach((r, i) => {
        if (!valid(r[key])) return;
        if (last != null && dec(r[key]).gt(dec(last))) raise(key, '请按数值从高到低排列', false, i, group);
        last = r[key];
      });
    }
    for (const [i, r] of d.sources.entries()) {
      if (rounded(r.emissions) !== rounded(r.allocated))
        raise('allocated', '请核对该排放源的排放量和归属值', true, i, 'sources');
    }
    for (const [i, r] of d.own.entries()) {
      const made = d.goods.filter((g) => g.cn === r.cn);
      if (!made.length) raise('cn', '自产前体未关联到生产产品，请核实 CN 编码与生产范围', true, i, 'own');
      if (made.length && !made.some((g) => g.name === r.name))
        raise('name', '自产前体名称与相同 CN 的产品不一致，请核对名称', true, i, 'own');
      if (made.length === 1 && dec(made[0].amount).gt(0) && valid(r.allocation)) {
        const expected = dec(r.amount).times(100).div(made[0].amount).toFixed(5, Decimal.ROUND_HALF_UP);
        if (rounded(r.allocation) !== expected)
          raise('allocation', '分摊比例应为 ' + expected + '%', false, i, 'own');
      }
      if (
        made.length &&
        +sum(
          d.own.filter((a) => a.cn === r.cn),
          'amount',
        ) > +sum(made, 'amount')
      )
        raise('amount', '自产前体用量超过该编码的产量', false, i, 'own');
    }
  } else if (!d.syncSource) check('total', sum(d.processes, 'direct'), '工艺直接排放合计', true);
  for (const [i, r] of d.processes.entries()) {
    if (d.processes.findIndex((x) => x.process === r.process) !== i)
      raise('process', '工艺名称重复，请区分生产路线', false, i, 'processes');
    if (
      full &&
      d.sources.every((s) => s.process) &&
      d.sources.length &&
      !d.sources.some((g) => g.process === r.process)
    )
      raise('process', '第 30 题尚无此工艺的排放源，请在核算明细中补充', true, i, 'processes');
    if (
      full &&
      d.goods.some((g) => g.process === r.process && valid(g.amount)) &&
      +sum(
        d.buy.filter((a) => a.process === r.process),
        'amount',
      ) >
        +sum(
          d.goods.filter((g) => g.process === r.process),
          'amount',
        )
    )
      raise('process', '外购前体用量大于产量，请核实损耗及单位', true, i, 'processes');
  }
  for (const [i, r] of d.goods.entries()) {
    const bad = (k, msg) => raise(k, msg, false, i, 'goods');
    if (d.industry === '铝制品' && valid(r.scrap) && valid(r.treated) && +r.treated > +r.scrap)
      raise('treated', '预处理废铝占比高于废铝使用占比，请核对两项的分母与统计范围', true, i, 'goods');
    if (d.industry === '电力' && r.unit !== 'MWh') bad('unit', '电力请统一使用 MWh');
    if (!['电力', '其他'].includes(d.industry) && !isTonne(r.unit))
      bad('unit', '请将产品产量换算为吨，功能单位填 t，排放强度按每吨填写');
    if (d.industry === '铝制品' && r.cn && !String(r.cn).startsWith('76'))
      bad('cn', '请核实铝产品编码，应以 76 开头');
    if (r.unit !== d.goods[0].unit) bad('unit', '请使用统一的产量单位');
    if (+r.amount === 0) bad('amount', '产量须大于零');
    if (r.annex === '否' && !equal(dec(r.realShare).plus(dec(r.defaultShare)).toFixed(), 100))
      bad('defaultShare', '实际值与默认值份额合计须为 100%');
    if (
      (r.quality === '默认值' && +r.share !== 100) ||
      (r.quality === '监测确定' && +r.share !== 0) ||
      (r.quality === '混合' && !(+r.share > 0 && +r.share < 100) && metrics[i].quality !== '混合')
    )
      bad('share', '占比与数据质量选择不符');
    if (
      r.含氮量 != null &&
      !equal(
        ['硝态氮', '铵态氮', '尿素态氮', '其他形态氮'].reduce((a, k) => a.plus(dec(r[k])), dec(0)).toFixed(),
        r.含氮量,
      )
    )
      bad('含氮量', '各形态氮含量之和须等于含氮量');
  }
  for (const [i, r] of d.defaults.entries()) {
    const match = matchDefault(config, r.cn, r.country, d.period);
    if (!match)
      raise(
        'value',
        +d.period === 2025 && baseReference(config, r.cn, r.country)
          ? '2025 年试填仅提供基础值参考，请核实适用依据'
          : '库中没有此组合，请人工核对适用默认值',
        true,
        i,
        'defaults',
      );
    else if (!equal(r.value, match.value))
      raise('value', '内置默认值为 ' + match.value + '，请核对年份与原产国', false, i, 'defaults');
  }
  for (const [i, r] of (d.annexes || []).entries()) {
    if (d.annexes.findIndex((a) => a.eori === r.eori) !== i)
      raise('eori', '每个申报人仅生成一份附录，请合并重复 EORI', false, i, 'annexes');
    if (+r.quantity === 0) raise('quantity', '合规进口电量须大于零', false, i, 'annexes');
  }
  if (full) {
    const expectedTop = rankShares(d.goods);
    if (outputReady(d.goods) && d.topGoods.length && d.topGoods.length < Math.min(5, d.goods.length))
      raise('share', '请核对重点产品是否漏填。可点击“按产品产量生成”', true, 0, 'topGoods');
    for (const [i, r] of d.topGoods.entries()) {
      if (!outputReady(d.goods)) continue;
      const ref = expectedTop.find((g) => g.cn === r.cn && g.process === r.process && g.name === r.name);
      const product = d.goods.find((g) => g.cn === r.cn && g.process === r.process && g.name === r.name);
      const fifth =
        expectedTop[4] &&
        d.goods.find(
          (g) =>
            g.cn === expectedTop[4].cn && g.process === expectedTop[4].process && g.name === expectedTop[4].name,
        );
      if (!ref && product && fifth && dec(product.amount).lt(dec(fifth.amount)))
        raise('cn', '此产品未进入前五项，请按产品产量重新生成', false, i, 'topGoods');
      if (
        d.topGoods.slice(0, i).some((a) => a.cn === r.cn && a.process === r.process && a.name === r.name) &&
        d.goods.filter((g) => g.cn === r.cn && g.process === r.process && g.name === r.name).length === 1
      )
        raise('cn', '同一工艺的重点产品重复，请核对产品明细', false, i, 'topGoods');
      if (ref && valid(r.share) && Math.abs(+ref.share - Number(r.share)) > 0.001001)
        raise('share', '与产量推算的 ' + ref.share + '% 不符，请核实质量口径', true, i, 'topGoods');
    }
    for (const [i, g] of d.goods.entries()) {
      const m = metrics[i];
      if (m.direct && valid(g.direct) && rounded(g.direct) !== m.direct)
        raise('direct', '按归属排放和已列前体复算为 ' + m.direct + '，保存时将采用复算结果', true, i, 'goods');
    }
  }
  if (d.demo) raise('operator', '演示数据，仅供试填', true);
  return issues;
}

// Accept only fields used by the selected template. IDs, grants and history are never imported.
export function importFiling(input) {
  const bad = () => {
    throw Error('数据格式有误，请使用报告导入示例中的字段及行结构');
  };
  if (
    !input ||
    !types.includes(input.type) ||
    typeof input.industry !== 'string' ||
    !Object.hasOwn(routes, input.industry)
  )
    bad();
  const d = { ...fresh(input.type, input.industry), ...input };
  delete d.syncSource;
  delete d.syncId;
  const scalar = (v) => v == null || ['string', 'number'].includes(typeof v);
  const row = (r) => {
    if (
      !r ||
      typeof r !== 'object' ||
      Array.isArray(r) ||
      !Object.values(r).every((v) => scalar(v) || (Array.isArray(v) && v.every((x) => typeof x === 'string')))
    )
      bad();
  };
  for (const [k, v] of Object.entries(d)) {
    if (scalar(v)) continue;
    if (!Array.isArray(v) || v.length > 500) bad();
    if (k === 'attributes' || k === 'gasKinds') {
      if (v.some((x) => typeof x !== 'string')) bad();
    } else v.forEach(row);
  }
  if (!['processes', 'goods'].every((k) => Array.isArray(d[k])) || !d.goods.length || !d.processes.length) bad();
  for (const b of layout(d).flatMap((step) => step.sections)) {
    if (b.key && d[b.key] != null && !Array.isArray(d[b.key])) bad();
    for (const r of b.key ? d[b.key] || [] : [d])
      for (const f of b.fields(r)) {
        const v = r[f.key];
        if (v == null) continue;
        if (f.kind === 'checks' ? !Array.isArray(v) : !scalar(v)) bad();
      }
  }
  delete d.reviewSummary;
  return recalculate(project(d));
}
