import { layout, project, pathOf, rounded, routes } from './filing.mjs';

export const model = 'deepseek-v4-pro';
export const endpoint = 'https://cbam-review-wmd-1215.confirm-home-7366405a.workers.dev/review';
// Only export numeric measurements, system-defined options and anonymous row links.
// Free text, including user-written summaries and formulas, never becomes prompt content.
function measurement(f, v, processes, industry) {
  if (v == null || v === '') return;
  if (Array.isArray(f.kind)) return f.kind.includes(v) ? v : undefined;
  const value = String(v).trim();
  if (['num', 'pct', 'months'].includes(f.kind) && /^-?(?:\d+\.?\d*|\.\d+)$/.test(value) && value.length < 40)
    return value;
  if (f.kind === 'year' && /^\d{4}$/.test(value)) return value;
  if (f.kind === 'cn' && /^\d{8}$/.test(value)) return value;
  if (f.key === 'unit' && ['t', 'MWh', 'kg', 'GJ', 'TJ', 'Nm³', 'm³', 'kWh'].includes(value)) return value;
  if (f.kind === 'route' && routes[industry]?.includes(value)) return value;
  if (f.key === 'process' && processes.has(v)) return '工艺' + processes.get(v);
}

export function reviewPacket(raw, issues = [], previous = null) {
  const d = project(raw, false);
  const processes = new Map(d.processes.map((p, i) => [p.process, i + 1]).filter(([v]) => v));
  const targets = new Map(),
    fields = {},
    changes = [],
    hints = [];
  const before = previous ? project(previous, false) : null;
  for (const [s, step] of layout(d).entries())
    for (const b of step.sections) {
      const rows = b.key ? d[b.key] : [d];
      rows.forEach((r, i) => {
        for (const f of b.fields(r)) {
          const id = pathOf(b, i, f.key),
            value = measurement(f, r[f.key], processes, d.industry);
          if (value === undefined) continue;
          const label = b.title + (b.key ? ' 第 ' + (i + 1) + ' 行' : '') + ' · ' + f.label;
          targets.set(id, { s, id, label });
          const unit = f.kind === 'pct' ? '%' : f.kind === 'num' ? f.hint : undefined;
          fields[id] = [f.label + (unit ? ' (' + unit + ')' : ''), value];
          if (
            before &&
            !b.key &&
            ['total', 'output', 'indirect', 'purchasedTotal', 'period', 'type', 'industry'].includes(f.key)
          ) {
            const old = measurement(f, before[f.key], processes, before.industry);
            if (old !== undefined && old !== value) changes.push({ id, from: old, to: value });
          }
        }
      });
    }
  for (const x of issues) targets.set(x.id, x);
  const reason = (s) =>
    /请填写|请补充至少/.test(s)
      ? '缺少必填信息'
      : /比例|占比|分配|分摊/.test(s)
        ? '比例或分配待核对'
        : /排放|核算|系数/.test(s)
          ? '排放计算待核对'
          : /范围|格式|输入|必须/.test(s)
            ? '格式或范围有误'
            : '数值或关联关系待核对';
  const checks = issues.map((x) => [x.id, x.label, x.warn ? '预警' : '错误', reason(x.message)]);
  const hint = (id, text) => {
    if (targets.has(id)) hints.push({ ...targets.get(id), text });
  };
  d.goods.forEach((g, i) => {
    if (
      g.share !== '' &&
      ((g.quality === '监测确定' && +g.share > 0) ||
        (g.quality === '默认值' && +g.share !== 100) ||
        (g.quality === '混合' && (+g.share === 0 || +g.share === 100)))
    )
      hint('goods-' + i + '-share', '数据质量与默认值占比可能不一致，请复核监测数据和默认值分别覆盖的范围。');
    if (g.amount != null && String(g.amount).trim() !== '' && +g.amount === 0 && +g.direct > 0)
      hint('goods-' + i + '-amount', '该工艺产量为零，但单位直接嵌入排放为正，请核对报告期和产量单位。');
  });
  if (new Set(d.goods.map((g) => g.unit?.toString().trim()).filter(Boolean)).size > 1)
    hint('main-0-output', '产品功能单位不同，合计产量前请先核对换算口径。');
  return { targets, hints, body: { fields, checks, changes: before ? changes : null } };
}

export function localSummary(raw) {
  const d = project(raw, false);
  const methods = [...new Set((d.sources || []).map((source) => source.method).filter(Boolean))];
  const scope = methods.length
    ? '本报告按排放源列示直接排放量及其归属，涉及的核算方法包括' + methods.join('、') + '。'
    : '本报告按生产工艺列示直接排放量，并列出产品的特定嵌入免费分配额。';
  return scope + '产品明细按生产工艺和 CN 编码列示产量、单位直接嵌入排放及默认值占比。';
}

export function facts(raw) {
  const d = project(raw, false);
  return (
    d.period +
    ' 年' +
    d.industry +
    d.type +
    '列示了 ' +
    d.processes.length +
    ' 项生产工艺和 ' +
    d.goods.length +
    ' 条产品记录。设施直接排放总量为 ' +
    rounded(d.total) +
    ' tCO₂e' +
    (d.indirect != null && d.indirect !== '' ? '，间接排放总量为 ' + rounded(d.indirect) + ' tCO₂e' : '') +
    '。'
  );
}

export const system = `你是 CBAM 排放报告复核助手。输入为脱敏 JSON，fields 的键为定位 ID，值为[字段名,值]。checks 为本地校验结果[ID,标签,级别,提示]。changes 为同一报告上版至今部分总量或基本选项变化，null 表示无上版。
请结合填报口径、单位、数量级、工艺与产品、排放源及前体关联分析。优先解释本地问题的可能原因和核对步骤；指出有证据的额外疑点并说明不确定性。第 7 题设施直接排放独立填报，与第 29、30 题工艺排放合计不同并非错误。第 18、19、27 题分别填报。不要把设施总量直接等同于含前体的产品嵌入排放。实际值按批次用量加权，跨期按同一来源分列，多设施按同一 CN 的全部来源或有依据的指定设施计算。两项汇总不重复计入产品排放。原产国和来源设施已脱敏，不得推断缺少设施或分组有误。不要推断省略的字段缺失，不得编造数据或法规，不作合规结论。
只输出中文 JSON 对象 {"findings":[{"id":"现有 ID","text":"原因和核对动作"}],"summary":"可供主报告采用的简短核算范围和方法说明","comparison":"对上版变化的复核建议"}。最多六条建议，每条限一百五十字，可为空数组。summary 限二百字，纯文字，不写数字、版本差异、评价或整改建议，系统另附精确数值。无变化则 comparison 为空。所有值为纯文本。`;

function clean(v, max = 260) {
  return typeof v === 'string'
    ? v
        .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
        .trim()
        .slice(0, max)
    : '';
}
export function parseReview(content, packet) {
  const value = JSON.parse(
    content
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, ''),
  );
  if (!Array.isArray(value?.findings) || typeof value.summary !== 'string') throw Error();
  const findings = [];
  for (const x of value.findings) {
    const target = packet.targets.get(x?.id),
      text = clean(x?.text);
    if (target && text && !findings.some((y) => y.id === x.id)) findings.push({ ...target, text });
    if (findings.length === 6) break;
  }
  const summary = clean(value.summary, 400);
  if (!findings.length && !summary) throw Error();
  return {
    findings,
    summary: /[0-9０-９]/.test(summary) ? '' : summary,
    comparison: packet.body.changes?.length ? clean(value.comparison) : '',
  };
}

export async function requestReview(packet, signal) {
  const body = JSON.stringify(packet.body);
  if (body.length > 48000) throw Error('明细超过单次复核上限，未发送数据。请使用本地校验。');
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      signal,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
  } catch {
    throw Error('无法连接复核服务，可稍后再试。本地校验和导出仍可使用。');
  }
  if (response.status === 429) {
    const info = await response.json().catch(() => ({}));
    throw Error(
      info.error === 'day'
        ? '今日全站 50 次复核额度已用完，北京时间零点后可再试。'
        : '同一 IP 每 10 分钟最多复核 3 次，请稍后再试。',
    );
  }
  if (!response.ok)
    throw Error(
      response.status === 400
        ? '复核字段无法识别，请检查数据或刷新页面。'
        : '智能复核暂不可用，可继续本地校验和导出。',
    );
  try {
    return parseReview(await response.text(), packet);
  } catch {
    throw Error('模型未返回可用的复核内容，请重试。');
  }
}
