import { inspect, project, recalculate, template, titleOf, types, routes } from './filing.mjs';
export function transition(old, req, user, config) {
  const { action, id, rev, data, reason, version } = req;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(id)) throw Error('无效的报告编号');
  const { role, name } = user;
  if (old?.deleted || rev !== (old?.rev || 0)) throw Error('报告已更新，请返回列表重新加载');
  const writable = ['operator', 'local', 'admin'].includes(role);
  const review = ['admin', 'local'].includes(role);
  const time = new Date().toISOString();
  const row = old ? { ...old } : { id, rev: 0, status: '暂存', versions: [], logs: [], org: user.org };
  const editable = ['暂存', '待提交', '已驳回'].includes(row.status);
  const log = { action, time, name, note: '' };
  if (['暂存', '生成', '提交'].includes(action) && writable && editable) {
    if (!types.includes(data.type) || !Object.hasOwn(routes, data.industry)) throw Error('报告类型或行业无效');
    const visible = project(data);
    // Synchronized reports validate against the full-report snapshot, including both computed fields.
    row.data = visible.syncSource ? visible : recalculate(visible);
    row.filename = typeof req.filename === 'string' ? req.filename.trim().replace(/\.docx$/i, '') : '';
    if (old?.data) {
      const keys = new Set([...Object.keys(old.data), ...Object.keys(row.data)]);
      log.fields = [...keys].filter((k) => JSON.stringify(old.data[k]) !== JSON.stringify(row.data[k]));
    }
    if (action !== '暂存') {
      const error = inspect(row.data, config).find((x) => !x.warn);
      if (error) throw Error(error.label + ' · ' + error.message);
      row.status = action === '生成' ? '待提交' : '已提交';
      row.versions = [
        ...row.versions,
        {
          data: row.data,
          number: row.versions.length + 1,
          layoutVersion: 2,
          time,
          name,
          template,
          filename: row.filename || titleOf(row.data),
        },
      ];
      log.note = 'V' + row.versions.length + ' · ' + row.versions[row.versions.length - 1].filename;
    } else row.status = '暂存';
  } else if (
    action === '删除' &&
    old &&
    ((writable && row.status === '暂存' && !row.everSubmitted) || (role === 'admin' && row.everSubmitted))
  ) {
    row.deleted = true;
    row.versions = [];
    row.data = null;
  } else if (action === '导出' && writable && old && Number.isInteger(version) && row.versions[version]) {
    log.note = 'V' + (Number(version) + 1) + ' · ' + row.versions[version].filename;
  } else if (action === '驳回' && review && row.status === '已提交' && reason?.trim()) {
    row.status = '已驳回';
    log.note = reason.trim();
    row.reason = log.note;
  } else if (action === '归档' && review && row.status === '已提交') {
    row.status = '已归档';
  } else throw Error('无权执行此操作或报告状态已变化');
  row.everSubmitted = !!(row.everSubmitted || row.status === '已提交');
  row.rev++;
  row.updated = time;
  row.logs = [...row.logs, log];
  return row;
}
