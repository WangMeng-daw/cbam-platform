type Metric = {
  linked?: boolean;
  split?: boolean;
  reason?: string;
  note?: string;
  total?: string;
  defaults?: string;
  direct?: string;
  share?: string;
  processTotal?: string;
  upstream?: string;
  adjustment?: string;
};
type Props = {
  metric: Metric;
  row: { amount?: string | number; unit?: string; allocatedTotal?: string; defaultTotal?: string };
  index: number;
  change: (key: string, value: string) => void;
};
export function MetricNote({ metric: m, row, index, change }: Props) {
  if (!m) return null;
  if (m.linked)
    return <p>两项指标已从完整报告第 15 题同步。需要更正时，请修改完整报告的产量、排放源或前体明细。</p>;
  return (
    <div className="fr-banner fr-metric" aria-live="polite">
      <strong>产品排放计算依据</strong>
      {m.split && (
        <>
          <p>{m.reason || m.note}</p>
          <div className="fr-grid">
            {(['allocatedTotal', 'defaultTotal'] as const).map((k) => (
              <label className="fr-field" key={k}>
                {k === 'allocatedTotal' ? '本产品直接嵌入排放总量（含前体）' : '其中采用默认值的排放量'}（tCO₂e）
                <input
                  id={'goods-' + index + '-' + k}
                  inputMode="decimal"
                  value={row[k] ?? ''}
                  onChange={(e) => change(k, e.target.value)}
                />
              </label>
            ))}
          </div>
        </>
      )}
      {m.reason && !m.split && <p>{m.reason}</p>}
      {m.direct && (
        <>
          {m.processTotal && (
            <div>
              归属直接排放 {m.processTotal} tCO₂e{m.upstream && ' ＋ 前体嵌入排放 ' + m.upstream + ' tCO₂e'}
            </div>
          )}
          {m.adjustment && Number(m.adjustment) !== 0 && (
            <p>
              前体排放已按适用批次的加权结果分配，与本工艺逐批合计相差 {m.adjustment}{' '}
              tCO₂e。该差额已包含在前体嵌入排放中。
            </p>
          )}
          <div>
            特定直接嵌入排放　{m.total} ÷ {row.amount} ={' '}
            <b>
              {m.direct} tCO₂e/{row.unit || '功能单位'}
            </b>
          </div>
          <div>
            默认值排放占比　
            {Number(m.total) === 0 ? '总排放为零，按零显示' : m.defaults + ' ÷ ' + m.total + ' × 100%'} ={' '}
            <b>{m.share}%</b>
          </div>
        </>
      )}
    </div>
  );
}
