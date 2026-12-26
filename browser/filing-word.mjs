import { strToU8, zipSync } from 'fflate';
import { facts } from '../lib/filing-review.mjs';
import { coefficient, layout, productList, project, rounded, titleOf } from '../lib/filing.mjs';
import { actualBatches, assignBatchProcesses, purchaseRates } from '../lib/filing-metrics.mjs';
import { processTotals } from '../lib/filing-sources.mjs';
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const esc = (s) =>
  String(s)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
const bodyStyle =
  xml +
  '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  '<w:style w:type="paragraph" w:styleId="ReportBody"><w:name w:val="报告正文"/>' +
  '<w:pPr><w:ind w:firstLine="400" w:firstLineChars="200"/></w:pPr></w:style></w:styles>';
const p = (text, size = 20, bold = false, color = '233E36', level = -1, style = '') =>
  '<w:p><w:pPr>' +
  (style === 'body' ? '<w:pStyle w:val="ReportBody"/>' : '') +
  (level >= 0 || style === 'header' ? '<w:keepNext/>' : '') +
  (style === 'cell' || style === 'header'
    ? '<w:spacing w:before="40" w:after="45"/>'
    : '<w:spacing w:before="' + (level >= 0 ? 170 : 40) + '" w:after="80"/>') +
  (level >= 0 ? '<w:outlineLvl w:val="' + level + '"/>' : '') +
  '</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="宋体" w:cs="Arial"/>' +
  (bold ? '<w:b/>' : '') +
  '<w:color w:val="' +
  color +
  '"/><w:sz w:val="' +
  size +
  '"/></w:rPr>' +
  esc(text)
    .split('\n')
    .map((line) => '<w:t xml:space="preserve">' + line + '</w:t>')
    .join('<w:br/>') +
  '</w:r></w:p>';
const prose = (text) =>
  text
    .split(/\r\n?|\n/)
    .map((line) => p(line, 20, false, '233E36', -1, 'body'))
    .join('');
const cell = (s, k, keepNext) =>
  '<w:tc><w:tcPr><w:tcW w:w="' +
  (k ? 3450 : 6000) +
  '" w:type="dxa"/>' +
  (k ? '<w:shd w:fill="EBF2E8"/>' : '') +
  '</w:tcPr>' +
  p(s, 20, k, '233E36', -1, keepNext ? 'header' : 'cell') +
  '</w:tc>';
const table = (rows, keepTogether = false) =>
  '<w:tbl><w:tblPr><w:tblW w:w="9450" w:type="dxa"/><w:tblBorders>' +
  ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((x) => '<w:' + x + ' w:val="single" w:sz="5" w:color="CBD9D0"/>')
    .join('') +
  '</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="3450"/><w:gridCol w:w="6000"/></w:tblGrid>' +
  rows
    .map(([label, value], i) => {
      const keepNext = keepTogether && i < rows.length - 1;
      return (
        '<w:tr><w:trPr><w:cantSplit/></w:trPr>' +
        cell(label, true, keepNext) +
        cell(value, false, keepNext) +
        '</w:tr>'
      );
    })
    .join('') +
  '</w:tbl>';
// Use a repeating heading row for the tabular schedules. Variable, long records
// (products and source calculations) retain the two-column form to avoid clipping.
function schedule(columns, rows) {
  const width = Math.floor(9450 / columns.length);
  const column = '<w:gridCol w:w="' + width + '"/>';
  const draw = (values, header) =>
    '<w:tr><w:trPr><w:cantSplit/>' +
    (header ? '<w:tblHeader/>' : '') +
    '</w:trPr>' +
    values
      .map(
        (value) =>
          '<w:tc><w:tcPr><w:tcW w:w="' +
          width +
          '" w:type="dxa"/>' +
          (header ? '<w:shd w:fill="EBF2E8"/>' : '') +
          '</w:tcPr>' +
          p(value, 19, header, '233E36', -1, header ? 'header' : 'cell') +
          '</w:tc>',
      )
      .join('') +
    '</w:tr>';
  return (
    table([]).split('<w:tblGrid>')[0] +
    '<w:tblGrid>' +
    column.repeat(columns.length) +
    '</w:tblGrid>' +
    draw(
      columns.map((c) => c.label ?? c),
      true,
    ) +
    rows.map((r) => draw(r, false)).join('') +
    '</w:tbl>'
  );
}
function processSchedule(d) {
  const indirect = d.goods.some((g) => g.annex === '否');
  const totals = processTotals(d);
  return (
    p('30 · 分工艺归属排放汇总', 21, true, '285A48', 2) +
    (totals.length
      ? schedule(
          ['生产工艺', '源流数', '归属直接排放（tCO₂e）', ...(indirect ? ['归属间接排放（tCO₂e）'] : [])],
          totals.map((r) => [r.process || '未指定', r.count, r.direct, ...(indirect ? [r.indirect] : [])]),
        )
      : p('无'))
  );
}
function batchSchedule(d) {
  const groups = actualBatches(d).filter((x) => !x.issue);
  if (!groups.length) return '';
  return (
    p('实际值批次加权汇总', 21, true, '285A48', 2) +
    schedule(
      ['生产工艺', 'CN 编码及原产国', '批次用量合计（t）', '排放合计（tCO₂e）', '加权实际值（tCO₂e/t）'],
      groups.map((x) => [x.process, x.cn + '\n' + x.country, x.amount, x.emissions, x.weighted]),
    )
  );
}
function productSchedule(d) {
  const products = productList(d);
  return (
    p('31 · 按工艺路线分列的产品清单', 21, true, '285A48', 2) +
    (products.length
      ? schedule(
          ['生产工艺', '工艺路线', 'CN 编码', '产品名称', '产量', '功能单位'],
          products.map((r) => [
            r.process || '未指定',
            r.route || '未指定',
            r.cn || '无',
            r.name || '无',
            r.amount ?? '无',
            r.unit || '无',
          ]),
        )
      : p('无'))
  );
}
function printField(f, v, row, d, current) {
  if (f.key === 'rateBasis' && !v) return purchaseRates(d, row).basis || '未指定';
  if (v == null || v === '') return '无';
  if (current && f.key === 'imported') return v === '是' ? '适用' : '不适用';
  if (Array.isArray(v)) return v.join('、');
  if (f.kind === 'pct') return v + ' %';
  if (f.kind !== 'num') return v;
  const unit =
    f.key === 'output'
      ? d.goods?.[0]?.unit || ''
      : f.key === 'altAmount'
        ? row.altUnit || ''
        : f.hint.replace('功能单位', row.unit || '功能单位').replace('活动单位', row.unit || '活动单位');
  const n =
    current && f.key === 'factor' && f.label === '核算系数'
      ? coefficient(v)
      : f.label.includes('因子')
        ? rounded(v, 3)
        : unit.startsWith('tCO₂')
          ? rounded(v)
          : v;
  return n + (unit && !unit.includes('合计') ? ' ' + unit : '');
}
export function word(version, annex = -1) {
  const d = project(version.data, false),
    isAnnex = annex >= 0,
    current = version.layoutVersion === 2;
  if (d.actuals?.some((r) => r.batchAmount)) assignBatchProcesses(d);
  const docTitle = isAnnex
    ? '1.1.1 进口电力申报人专用附录'
    : d.type === '完整报告'
      ? '1.1 ' + (version.title || '运营商完整排放报告')
      : '1.2 ' + (version.title || '运营商简明排放报告');
  let body =
    p('CBAM    /    ' + d.period + '    ·    ' + version.template, 19, true, '557957') +
    p(docTitle, 34, true, '184B3A', 0);
  if (d.demo) body += p('演示数据 · 仅供试填', 22, true, 'AD512C');
  body += p(d.operator + '    /    ' + d.facility + '    ·    ' + version.time.slice(0, 10));
  if (current && !isAnnex)
    body += p(
      '版本 V' +
        version.number +
        '    填报人 ' +
        d.author +
        '    生成时间 ' +
        version.time.slice(0, 19).replace('T', ' ') +
        ' UTC',
      18,
      false,
      '557957',
    );
  if (!isAnnex && d.reviewSummary)
    body += p('核算摘要', 26, true, '226149', 1) + prose(facts(d)) + prose(d.reviewSummary);
  if (isAnnex)
    body += table([
      ['设施识别码', d.registry],
      ['报告期', d.period],
    ]);
  for (const step of layout(d)) {
    if ((step.title === '进口电力附录') !== isAnnex) continue;
    body += p(step.title, 26, true, '226149', 1);
    for (const b of step.sections) {
      const list = b.key ? (isAnnex ? [d.annexes[annex]] : d[b.key]) : [d];
      if (
        current &&
        list.length &&
        [
          'processes',
          'topGoods',
          'fuels',
          'materials',
          'largest',
          'supply',
          'electricFactors',
          'buy',
          'ownFacility',
          'usedPrecursors',
          'electricityByProcess',
          'defaults',
          'balance',
        ].includes(b.key)
      ) {
        const columns = b
          .fields(list[0])
          .filter(
            (f) =>
              f.key !== 'rateBasis' ||
              list.some((r) => r.rateBasis) ||
              ['2026.12.26 · IV.1', '2026.12.26 · IV.2', '2026.12.26 · IV.3'].includes(version.template),
          );
        body +=
          p(b.title, 21, true, '285A48', 2) +
          schedule(
            columns,
            list.map((row) => columns.map((f) => printField(f, row[f.key], row, d, true))),
          );
        continue;
      }
      if (!list.length) body += p(b.title, 21, true, '285A48', 2) + p('无');
      list.forEach((row, i) => {
        body += p(b.title + (list.length > 1 ? ' · ' + (i + 1) : ''), 21, true, '285A48', 2);
        const fields = b
          .fields(row)
          .filter(
            (f) =>
              !(
                (['periods', 'multiple'].includes(b.key) && f.optional) ||
                (b.key === 'actuals' && ['batchAmount', 'process', 'sourceFacility'].includes(f.key))
              ) ||
              (row[f.key] != null && row[f.key] !== ''),
          )
          .map((f) => {
            const field =
              f.key === 'direct' &&
              ((b.key === 'actuals' && row.batchAmount) ||
                (['multiple', 'periods'].includes(b.key) && row.weightQty))
                ? { ...f, hint: 'tCO₂e/t' }
                : f;
            return [field.label, printField(field, row[field.key], row, d, current)];
          });
        if (current && b.fields(row)[0]?.key === 'continuous' && d.continuous === '否')
          fields.push(['适用温室气体及最大排放源', '无']);
        if (
          b.key === 'goods' &&
          d.type === '完整报告' &&
          !row.industryValues &&
          ['氢气', '电力', '其他'].includes(d.industry)
        )
          fields.push(['行业参数', '不适用']);
        body += table(
          fields,
          (b.key === 'actuals' && !!row.batchAmount) ||
            !!row.weightQty ||
            (version.template === '2026.12.26 · IV.3' && b.key === 'origins'),
        );
      });
      if (current && b.key === 'actuals' && list.some((r) => r.batchAmount)) body += batchSchedule(d);
      if (current && d.type === '完整报告' && b.key === 'sources') body += processSchedule(d);
      if (current && d.type === '完整报告' && b.key === 'goods') body += productSchedule(d);
    }
  }
  const main =
    xml +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    body +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1200" w:bottom="1100" w:left="1200" w:header="500" w:footer="500" w:gutter="0"/></w:sectPr></w:body></w:document>';
  return zipSync({
    '[Content_Types].xml': strToU8(
      xml +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      xml +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/styles.xml': strToU8(bodyStyle),
    'word/_rels/document.xml.rels': strToU8(
      xml +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    ),
    'word/document.xml': strToU8(main),
  });
}
export function bundle(versions) {
  const files = {};
  for (const [i, v] of versions.entries()) {
    const name =
      (versions.length > 1 ? i + 1 + '_' : '') +
      (v.filename || titleOf(v.data))
        .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
        .replace(/\.docx$/i, '')
        .slice(0, 150);
    files[name + '.docx'] = word(v);
    if (v.data.imported === '是' && v.data.type === '完整报告')
      v.data.annexes.forEach((r, j) => {
        files[name + '_附录' + (j + 1) + '_' + r.eori.replace(/[^A-Z0-9]/g, '') + '.docx'] = word(v, j);
      });
  }
  const names = Object.keys(files);
  return names.length === 1
    ? { name: names[0], bytes: files[names[0]] }
    : { name: 'CBAM_排放报告.zip', bytes: zipSync(files, { level: 0 }) };
}
