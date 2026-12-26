import { Plus } from 'lucide-react';
import { Field } from './controls';
import countries from '../lib/country-codes.json';
import { countryOptions } from '../lib/country-options.mjs';
import { productOptions } from '../lib/products.mjs';
import { precursorDefault } from '../lib/document-engine.mjs';
import { calculationBatches, sourceWeights, weightedActual } from '../lib/precursor-weighting.mjs';

type Purchase = {
  cn: string;
  country?: string;
  basis: 'actual' | 'default';
  period?: string | number;
  sourceFacility?: string;
  quantity: string | number;
  see: string | number;
};
type Props = {
  rows: Purchase[];
  onChange: (rows: Purchase[]) => void;
  config: { defaults: { country: string }[] };
  country: string;
  year: number;
  lang: number;
};

// Keep the names used as lookup keys by the default table, including older spellings.
const tableNames = new Map([
  ['BO', 'Bolivia'],
  ['KR', 'Korea, Republic of (South Korea'],
  ['SY', 'Syria'],
  ['VN', 'Viet Nam'],
]);
const origins = countryOptions(countries.records).slice(1);
const names = new Map(countries.records.map(({ code, name }) => [code, tableNames.get(code) || name]));
const codes = new Map([...names].reverse().map(([code, name]) => [name, code]));

export function PurchasedPrecursors({ rows, onChange, config, country, year, lang }: Props) {
  const t = (zh: string, en: string) => (lang ? en : zh);
  const weights = sourceWeights(calculationBatches(rows, country, year, 'current'), { year: String(year) });
  const listed = new Set(config.defaults.map((r) => r.country));
  const options = [
    ...origins.map((o) => ({
      ...o,
      label: o.value === 'CN' && !lang ? 'CN · 中国大陆' : o.label,
      searchText: o.searchText + ' ' + names.get(o.value),
    })),
    ...[...listed].filter((name) => !codes.has(name)).map((value) => ({ value, label: value })),
  ];
  const defaultOptions = options.filter((o) => listed.has(names.get(o.value) || o.value));
  const groups = new Map<string, Purchase[]>();
  const taggedCodes = new Set<string>();
  for (const row of rows) {
    if (row.basis !== 'actual' || !row.cn) continue;
    if (String(row.sourceFacility ?? '').trim()) taggedCodes.add(row.cn);
    const key = row.cn + ' · ' + (row.country || country);
    const group = groups.get(key) || [];
    group.push(row);
    groups.set(key, group);
  }
  function update(index: number, patch: Partial<Purchase>) {
    const next = [...rows];
    const row = { ...next[index], ...patch };
    if (row.basis === 'default') {
      delete row.period;
      delete row.sourceFacility;
    }
    next[index] = row;
    onChange(next);
  }
  function addBatch(index: number) {
    const { cn, basis, country: origin, period, sourceFacility } = rows[index];
    const next = [...rows];
    next.splice(index + 1, 0, {
      cn,
      basis,
      country: origin || country,
      quantity: '',
      see: '',
      ...(basis === 'actual' ? { period, sourceFacility } : {}),
    });
    onChange(next);
  }
  return (
    <div>
      <h5>{t('外购前体', 'Purchased precursors')}</h5>
      {rows.map((row, index) => {
        const origin = row.country || country;
        const matched = row.basis === 'default' && precursorDefault(config, row.cn, origin, year);
        const period = String(row.period ?? '').trim();
        const invalidPeriod = !!period && (!/^[12]\d{3}$/.test(period) || Number(period) > year);
        return (
          <div className="repeat-card" key={index}>
            <div className="row-head">
              <strong>
                {t('批次', 'Batch')} {index + 1}
              </strong>
              <button type="button" className="text-button" onClick={() => addBatch(index)}>
                <Plus size={15} />
                {t('添加同类批次', 'Add similar batch')}
              </button>
            </div>
            <div className="form-grid">
              <Field
                label={t('前体 CN 编码', 'Precursor CN code')}
                required
                searchable
                lang={lang}
                options={productOptions(config, lang)}
                value={row.cn}
                onChange={(cn: string) => update(index, { cn })}
              />
              <Field
                label={t('前体生产国', 'Precursor country of production')}
                required
                searchable
                searchKind="country"
                lang={lang}
                value={codes.get(origin) || origin}
                options={row.basis === 'actual' || !listed.has(origin) ? options : defaultOptions}
                onChange={(code: string) => update(index, { country: names.get(code) || code })}
              />
              <Field
                label={t('前体排放取值', 'Precursor emissions basis')}
                value={row.basis}
                options={[
                  { value: 'default', label: t('默认值', 'Default value') },
                  { value: 'actual', label: t('实际值', 'Actual value') },
                ]}
                onChange={(basis: Purchase['basis']) => update(index, { basis })}
              />
              <Field
                label={t('实际投入量（含损耗）', 'Purchased input including losses')}
                required
                unit="t"
                value={row.quantity}
                onChange={(quantity: string) => update(index, { quantity })}
              />
              {row.basis === 'actual' && (
                <>
                  <Field
                    label={t('前体实际 SEE', 'Measured precursor SEE')}
                    required
                    unit="tCO₂e/t"
                    value={row.see}
                    onChange={(see: string) => update(index, { see })}
                  />
                  <label className="field">
                    <span>{t('前体报告期', 'Precursor reporting period')}</span>
                    <div className={invalidPeriod ? 'input-wrap invalid' : 'input-wrap'}>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={row.period ?? ''}
                        placeholder={String(year)}
                        aria-invalid={invalidPeriod}
                        onChange={(e) => update(index, { period: e.target.value })}
                      />
                    </div>
                    {invalidPeriod ? (
                      <em>
                        {t('请填写不晚于成品年份的四位年份。', 'Enter a four-digit year up to the product year.')}
                      </em>
                    ) : (
                      <small className="field-hint">
                        {t(
                          '按实际生产时间填写，留空按成品年份。',
                          'Use the production year or leave blank for the product year.',
                        )}
                      </small>
                    )}
                  </label>
                  <Field
                    type="text"
                    label={t('来源生产设施名称或识别码', 'Source installation name or ID')}
                    wide
                    required={taggedCodes.has(row.cn)}
                    hint={t(
                      '同一设施请统一写法。标注来源后，同一 CN 编码的实际值批次都需填写。',
                      'Use a consistent name or ID. If one source is specified, enter it for all actual batches of this CN code.',
                    )}
                    value={row.sourceFacility}
                    onChange={(sourceFacility: string) => update(index, { sourceFacility })}
                  />
                </>
              )}
            </div>
            {row.basis === 'default' && row.cn && (
              <p className="muted" role="status">
                {row.cn} · {origin} · {year} ·{' '}
                {matched
                  ? t('默认 SEE', 'Default SEE') + ' ' + Number(matched.value).toFixed(5) + ' tCO₂e/t'
                  : t(
                      '没有匹配的默认值，请核对产地或选择实际值。',
                      'No matching default. Check the origin or select actual value.',
                    )}
              </p>
            )}
            <button
              type="button"
              className="text-button"
              onClick={() => onChange(rows.filter((_, k) => k !== index))}
            >
              {t('移除外购前体', 'Remove purchased precursor')}
            </button>
          </div>
        );
      })}
      {[...groups].map(([name, group]) => {
        if (group.length < 2) return null;
        const total = weightedActual(group.map((r) => ({ batchAmount: r.quantity, direct: r.see })));
        return (
          <div className="repeat-card" key={name} role="status">
            <strong>
              {name} · {group.length} {t('批实际值', 'actual batches')}
            </strong>
            {total ? (
              <div>
                {t('用量合计', 'Total input')} {total.amount} t · {t('加权实际值', 'Weighted SEE')}{' '}
                <b>{total.weighted} tCO₂e/t</b> · {t('排放合计', 'Total emissions')} {total.emissions} tCO₂e
              </div>
            ) : (
              <p className="muted">
                {t('请补齐各批次用量和实际值。', 'Enter the quantity and actual SEE of each batch.')}
              </p>
            )}
          </div>
        );
      })}
      {[...weights.periods, ...weights.multiple].map((line, index) => (
        <div className="repeat-card" role="status" key={'weight-' + index}>
          <strong>
            {line.cn} ·{' '}
            {'scope' in line ? t('多设施加权', 'Across installations') : t('跨报告期加权', 'Across periods')}
          </strong>
          <div>
            {line.weightEmissions} tCO₂e ÷ {line.weightQty} t = <b>{line.direct} tCO₂e/t</b>
          </div>
          <p className="muted">
            {lang
              ? 'Preview for this process. The full report pools the applicable batches for this CN code.'
              : line.details + ' 此处预览本工艺，完整报告按该编码适用批次汇总。'}
          </p>
        </div>
      ))}
      <button
        type="button"
        className="add-row"
        onClick={() => onChange([...rows, { cn: '', basis: 'default', quantity: '', see: '', country }])}
      >
        <Plus size={16} />
        {t('添加外购前体', 'Add purchased precursor')}
      </button>
    </div>
  );
}
