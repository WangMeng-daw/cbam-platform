import { session, recordEvent } from '../browser/device-accounts.mjs';
import { roles } from './device-accounts';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Download, FilePlus2, Files, History, Save } from 'lucide-react';
import {
  fresh,
  importFiling,
  layout,
  logic,
  project,
  inspect,
  example,
  fromCalculation,
  identity,
  states,
  types,
  titleOf,
  recalculate,
  linkedSummary,
  matchDefault,
  template,
} from '../lib/filing.mjs';
import { companyReport } from '../lib/profile-data.mjs';
import { filingApi, shared } from '../browser/filing-store.mjs';
import { bundle } from '../browser/filing-word.mjs';
import { FilingFields } from './filing-fields';
import { FilingReview } from './filing-review';
import { facts } from '../lib/filing-review.mjs';
import './filings.css';

function OfficialTemplates() {
  return (
    <div className="fr-row fr-official">
      <strong>欧委会官方资料</strong>
      <a
        href="https://taxation-customs.ec.europa.eu/document/download/9f3561bf-1ce5-4e76-83be-f6c1e739e1db_en?filename=CBAM+operator+emissions+report+template+-+V1.0+-+18.12.2026.xlsx"
        target="_blank"
        rel="noreferrer"
      >
        Excel 报告模板 ↗
      </a>
      <a
        href="https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/cbam-legislation-and-guidance_en#templates"
        target="_blank"
        rel="noreferrer"
      >
        模板及填写手册 ↗
      </a>
    </div>
  );
}
const uid = () =>
  crypto.randomUUID?.() ||
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
const stamp = (t: string) => new Date(t).toLocaleString('zh-CN', { hour12: false });
function download(versions: any[]) {
  const { name, bytes } = bundle(versions);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export default function Filings({ profiles, input, result, config, onDirty, go: navTo }: any) {
  const [rows, setRows] = useState<any[]>([]),
    [user, setUser] = useState<any>(),
    [item, setItem] = useState<any>(),
    [index, move] = useState(0),
    [checked, check] = useState(false),
    [name, rename] = useState(''),
    [dirty, mark] = useState(false);
  const [err, error] = useState(''),
    [msg, tell] = useState(''),
    [busy, setBusy] = useState(false),
    [filter, setFilter] = useState<any>({}),
    [selected, select] = useState<string[]>([]),
    [history, show] = useState(''),
    [users, setUsers] = useState<any[]>([]),
    [help, guide] = useState(false);
  const lock = useRef(false);
  const review = ['admin', 'local'].includes(user?.role),
    write = user?.role !== 'reviewer';
  function changed(v: boolean) {
    mark(v);
    onDirty.current = v;
  }
  useEffect(() => {
    if (!dirty) return;
    const leave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, [dirty]);
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    error('');
    tell('');
    try {
      await fn();
    } catch (e: any) {
      error(e.message || '操作失败，请检查存储空间或网络');
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function refresh() {
    const who = await filingApi('session');
    setUser(who);
    if (!who?.name) {
      setRows([]);
      select([]);
      show('');
    }
    if (who?.name) setRows(await filingApi('list'));
  }
  useEffect(() => {
    void run(refresh);
  }, []);
  const d = item?.data,
    steps: any[] = d ? layout(d) : [],
    issues: any[] = d ? inspect(d, config) : [],
    errors = issues.filter((x) => !x.warn);
  const visible = rows
    .filter(
      (r) =>
        ['period', 'type'].every((k) => !filter[k] || r.data[k] === filter[k]) &&
        (!filter.status || r.status === filter.status) &&
        (!filter.q || titleOf(r.data).includes(filter.q)),
    )
    .sort((a, b) => b.updated.localeCompare(a.updated));
  const chosen = visible.filter((r) => selected.includes(r.id) && r.status !== '暂存' && r.versions.length);
  const opened = rows.find((r) => r.id === history);
  const fieldTitles = new Map<string, string>();
  fieldTitles.set('syncSource', '同步来源');
  fieldTitles.set('reviewSummary', '核算摘要');
  if (opened)
    for (const step of layout(opened.data))
      for (const section of step.sections) {
        if (section.key) fieldTitles.set(section.key, section.title);
        else for (const f of section.fields()) fieldTitles.set(f.key, f.label);
      }
  function go(s: number, id = '') {
    move(s);
    requestAnimationFrame(() => {
      const el = document.getElementById(id || 'fr-top');
      el?.scrollIntoView({ block: 'start' });
      if (id) el?.focus({ preventScroll: true });
    });
  }
  function open(data: any, r?: any, previewReview = false) {
    if (!r && data.reviewSummary) data = { ...data, reviewSummary: undefined };
    if (!r && session() && !data.demo && !data.syncSource) {
      const facility = profiles.companies.length === 1 ? identity(companyReport(profiles.companies[0])) : {};
      data = { ...data, ...Object.fromEntries(Object.entries(facility).filter(([k, v]) => !!v && !data[k])) };
      data.author = user.name;
      if (!data.operator) data.operator = user.org;
    }
    let updated = false;
    if (data.syncSource && data.syncId) {
      const full = rows.find((source) => source.id === data.syncId && source.data.type === types[0]);
      if (full) {
        const latest = linkedSummary(full.data, data, full.id);
        if (JSON.stringify(latest.syncSource) !== JSON.stringify(data.syncSource)) {
          data = { ...latest, author: data.author || full.data.author };
          updated = true;
        }
      }
    }
    const computed = recalculate(data);
    const corrected =
      r &&
      data.goods.some((_: unknown, i: number) => {
        const next = computed.goods[i];
        return ['direct', 'share', 'quality'].some(
          (key) => String(data.goods[i][key] ?? '') !== String(next[key] ?? ''),
        );
      });
    if (corrected) delete computed.reviewSummary;
    setItem({ ...(r || { id: uid(), rev: 0, status: '暂存' }), data: computed });
    changed(!r || updated || !!corrected);
    check(previewReview);
    rename(r?.filename || '');
    show('');
    error('');
    tell(
      updated
        ? '已带入关联完整报告的最新数据，请核对后保存。'
        : corrected
          ? '已根据现有明细重新计算两项产品指标。请核对后保存，历史版本保持原样。'
          : '',
    );
    go(previewReview ? layout(data).length : 0, previewReview ? 'review-assistant' : '');
  }
  function back() {
    if (dirty && !confirm('当前修改未暂存，确定离开？')) return;
    setItem(null);
    changed(false);
    error('');
    tell('');
    void run(refresh);
  }
  function edit(data: any, summaryOnly = false) {
    if (data.syncSource && data.industry !== d.industry) {
      // Keep the baseline until the operator explicitly switches to independent entry.
      if (data.industry !== data.syncSource.industry) {
        error('请先改为独立填报，再切换行业。');
        return;
      }
    }
    if (!summaryOnly && d.reviewSummary) data = { ...data, reviewSummary: undefined };
    if ((data.type !== d.type || data.industry !== d.industry) && !data.syncSource) {
      if (!confirm('将切换填报模板，未适用的字段会清除。确定切换？')) return;
      if (data.industry !== d.industry) {
        const defaults = fresh(data.type, data.industry, data.period).goods[0];
        data = { ...data, goods: data.goods.map((r: any) => ({ ...r, ...defaults })) };
      }
      data =
        data.type !== d.type && data.type === types[1]
          ? linkedSummary({ ...data, type: types[0] })
          : project({ ...fresh(data.type, data.industry, data.period), ...data });
    }
    if (!summaryOnly && d.period !== data.period && data.actuals?.length && !data.syncSource) {
      data = {
        ...data,
        actuals: data.actuals.map((r: { basis?: string; year?: string }) => ({
          ...r,
          ...(r.basis === '默认报告期' ? { period: data.period } : {}),
          ...(!r.year || String(r.year) === String(d.period) ? { year: data.period } : {}),
        })),
      };
    }
    if (!summaryOnly && d.period !== data.period && data.defaults?.length && !data.syncSource) {
      const defaults = data.defaults.map((r: any) => {
        const old = matchDefault(config, r.cn, r.country, d.period),
          ref = matchDefault(config, r.cn, r.country, data.period);
        return { ...r, value: ref?.value ?? (old && String(r.value) === String(old.value) ? '' : r.value) };
      });
      data = { ...data, defaults };
    }
    if (
      data.type === types[0] &&
      data.formula === d.formula &&
      data.formula?.startsWith('【自动】') &&
      ['sources', 'goods', 'own', 'buy'].some((k) => data[k] !== d[k])
    ) {
      data = { ...data, formula: '【自动】' + logic(project(data)) };
    }
    setItem({ ...item, data: recalculate(data) });
    changed(true);
    tell(!summaryOnly && d.reviewSummary ? '填报数据有变化，已移除旧摘要，请在校验与导出中重新确认。' : '');
    error('');
  }
  async function act(r: any, action: string, extra: any = {}) {
    const next = await filingApi(action, { id: r.id, rev: r.rev, ...extra }, config);
    setRows((prev) => [next, ...prev.filter((x) => x.id !== r.id)].filter((x) => !x.deleted));
    if (item?.id === r.id) {
      setItem(next);
      changed(false);
    }
    return next;
  }
  function save(action: string) {
    if (action !== '暂存') {
      check(true);
      if (errors.length) {
        go(steps.length);
        return;
      }
    }
    void run(async () => {
      const next = await act(item, action, { data: d, filename: name.trim() });
      if (action === '生成') download([next.versions[next.versions.length - 1]]);
      if (action === '提交') {
        setItem(null);
        setFilter({});
        show(next.id);
      }
      tell(
        action === '暂存'
          ? '已暂存 · ' + stamp(next.updated)
          : action === '提交'
            ? shared() || session()
              ? '已提交至本企业核查队列'
              : '已在本机提交，未向外部发送'
            : '已生成并保留 V' + next.versions.length,
      );
    });
  }
  function batch(list: any[], version?: number) {
    void run(async () => {
      const versions = [];
      for (const r of list) {
        const n = version ?? r.versions.length - 1;
        const next = await act(r, '导出', { version: n });
        versions.push(next.versions[n]);
      }
      download(versions);
      select([]);
      tell('已导出 ' + versions.length + ' 份报告');
    });
  }
  const feedback = (
    <>
      {err && (
        <div role="alert" className="fr-banner fr-error">
          {err}
        </div>
      )}
      {msg && (
        <div role="status" className="fr-banner">
          {msg}
        </div>
      )}
    </>
  );
  function account(action: string, e: any) {
    e.preventDefault();
    const form = e.currentTarget,
      values = Object.fromEntries(new FormData(form));
    void run(async () => {
      await filingApi(action, values);
      form.reset();
      await refresh();
      if (action === 'create') setUsers(await filingApi('users'));
      tell('操作成功');
    });
  }
  if (!user?.name)
    return (
      <section className="ws-card fr">
        {feedback}
        {user && shared() ? (
          <form className="fr-row" onSubmit={(e) => account('login', e)}>
            <h3>团队报告库</h3>
            <input required name="name" placeholder="账号" />
            <input required type="password" name="password" placeholder="密码" />
            <button className="button primary">登录</button>
          </form>
        ) : (
          <button className="fr-link" onClick={() => run(refresh)}>
            加载报告库
          </button>
        )}
      </section>
    );
  const tool = (label: string, fn: () => void, danger = false) => (
    <button className={'fr-link ' + (danger ? 'fr-danger' : '')} onClick={fn}>
      {label}
    </button>
  );
  function validationFile() {
    const text = [
      titleOf(d),
      '全量校验结果',
      errors.length + ' 项错误，' + (issues.length - errors.length) + ' 项预警',
      ...issues.map((x) => [x.warn ? '预警' : '错误', steps[x.s].title, x.label, x.message].join(' ｜ ')),
    ].join('\n');
    void run(async () => {
      if (session()) await recordEvent('导出校验清单', item.id);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/plain;charset=utf-8' }));
      a.download = 'CBAM-校验清单.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    });
  }
  const controls = (
    <div className="fr-row">
      <button className="button secondary" onClick={() => save('暂存')}>
        <Save size={15} />
        暂存
      </button>
      <button
        className="button secondary"
        onClick={() => {
          check(true);
          go(steps.length);
        }}
      >
        全量校验 {errors.length || '✓'}
      </button>
      {index < steps.length ? (
        <button className="button primary" onClick={() => go(index + 1)}>
          下一步 →
        </button>
      ) : (
        <>
          <button className="button primary" onClick={() => save('生成')}>
            <Download size={15} />
            生成 Word
          </button>
          <button className="button secondary" onClick={() => save('提交')}>
            {shared() || session() ? '提交核查' : '提交本机核查'}
          </button>
        </>
      )}
    </div>
  );
  if (item)
    return (
      <fieldset disabled={busy} className="fr" id="fr-top">
        <section className="ws-card">
          <div className="fr-row">
            {tool('← 报告列表', back)}
            <strong>
              {d.type} · {d.industry} · {d.period}
            </strong>
            <small>{dirty ? '修改未暂存' : item.status}</small>
            <span className="fr-grow" />
            {controls}
          </div>
          {feedback}
          {!checked && errors.length > 0 && (
            <small>
              已完成 {steps.filter((_: any, i: number) => !errors.some((x) => x.s === i)).length} / {steps.length}{' '}
              步 · 点击全量校验可定位待补充的字段。
            </small>
          )}
          {item.reason && <p className="fr-error">上次驳回意见 · {item.reason}</p>}
          {d.demo && <p>演示数据仅供试填，请勿用于申报。</p>}
          <details className="fr-terms">
            <summary>填报术语和依据</summary>
            <dl>
              <dt>直接排放</dt>
              <dd>来自产品生产过程的排放，包含生产过程中消耗的热量或冷量在制取时的排放。</dd>
              <dt>间接排放</dt>
              <dd>生产产品消耗的电力在发电时产生的排放。</dd>
              <dt>实际排放与默认值</dt>
              <dd>
                实际排放根据生产及相关用电的一手数据核算。默认值采用二手数据计算或推导，用来表示产品的嵌入排放。
              </dd>
              <dt>特定嵌入排放</dt>
              <dd>单位产品对应的嵌入排放。填报时区分设施排放总量与单位产品排放，核对前体的归属范围。</dd>
            </dl>
            <a href="https://eur-lex.europa.eu/eli/reg/2023/956/2025-10-20/eng" target="_blank" rel="noreferrer">
              查阅条例第 3 条及附件 IV ↗
            </a>
          </details>
          <nav className="fr-steps">
            {[...steps, { title: '校验与导出' }].map((s: any, i: number) => {
              const count = errors.filter((x) => x.s === i).length;
              return (
                <button
                  key={i}
                  aria-current={index === i ? 'step' : undefined}
                  onClick={() => {
                    if (i === steps.length) check(true);
                    go(i);
                  }}
                >
                  <span>{i + 1}</span>
                  {s.title}
                  <small>
                    {i === steps.length ? errors.length + ' 项待改' : count ? count + ' 项待补充' : '✓ 已完成'}
                  </small>
                </button>
              );
            })}
          </nav>
          {d.syncSource && (
            <div className="fr-banner">
              {d.syncId
                ? '已关联完整报告。重新打开本简明报告时，将带入完整报告最近保存的数据。'
                : '按同步时的完整报告核对共用字段。可在第一步重新选择来源。'}
              <button
                className="fr-link"
                onClick={() => {
                  if (confirm('保留当前填写内容并解除完整报告的一致性核对？'))
                    edit({ ...d, syncSource: undefined, syncId: undefined });
                }}
              >
                改为独立填报
              </button>
            </div>
          )}
          {index === 0 && (
            <div className="fr-row fr-import">
              <strong>复用资料</strong>
              <select
                aria-label="关联设施"
                value=""
                onChange={(e) => {
                  const r = profiles.companies.find((x: any) => x.id === e.target.value);
                  if (r) {
                    const info = identity(companyReport(r));
                    edit({ ...d, ...info, author: d.author || info.author });
                  }
                }}
              >
                <option value="">选择企业设施（{profiles.companies.length}）</option>
                {profiles.companies.map((r: any) => (
                  <option key={r.id} value={r.id}>
                    {r.operatorName || r.name} · {r.name} · {r.city}
                  </option>
                ))}
              </select>
              {d.type === types[1] && (
                <select
                  value=""
                  aria-label="同步完整报告"
                  onChange={(e) => {
                    const r = rows.find((r) => r.id === e.target.value);
                    if (r && confirm('用完整报告覆盖当前共用字段？')) edit(linkedSummary(r.data, d, r.id));
                  }}
                >
                  <option value="">从完整报告同步</option>
                  {rows
                    .filter((r) => r.data.type === types[0])
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {titleOf(r.data)}
                      </option>
                    ))}
                </select>
              )}
            </div>
          )}
          {steps[index] ? (
            <FilingFields
              step={steps[index]}
              d={d}
              set={edit}
              issues={issues}
              checked={checked}
              config={config}
              profiles={profiles}
            />
          ) : (
            <>
              <div className="fr-row">
                <h3>全量校验</h3>
                {tool('下载校验清单', validationFile)}
              </div>
              {!errors.length && (
                <div className="fr-banner">
                  <CheckCircle2 size={16} /> 必填及一致性检查通过，可生成报告。
                </div>
              )}
              <FilingReview
                data={d}
                versions={item.versions}
                onReview={() => recordEvent('发起智能复核', item.id)}
                issues={issues}
                go={go}
                apply={(text: string) => edit({ ...d, reviewSummary: text }, true)}
              />
              {[false, true].map((warn) => (
                <section key={String(warn)} className="fr-section">
                  <h3>
                    {warn ? '预警 · 建议核实' : '错误 · 必须修改'}（{issues.filter((x) => x.warn === warn).length}
                    ）
                  </h3>
                  {issues
                    .filter((x) => x.warn === warn)
                    .map((x, i) => (
                      <button className="fr-issue" key={i} onClick={() => go(x.s, x.id)}>
                        <strong>{x.label}</strong>
                        <span>{x.message} →</span>
                      </button>
                    ))}
                </section>
              ))}
              <OfficialTemplates />
              <label className="fr-field">
                导出文件名
                <input
                  value={name}
                  placeholder={titleOf(d)}
                  onChange={(e) => {
                    rename(e.target.value);
                    changed(true);
                    tell('');
                  }}
                />
              </label>
              <p>
                模板 {user.tag || template} · 按附件 IV
                内容编排，提交前请复核。进口电力专用附录与主报告分别生成，打包为 ZIP。
              </p>
            </>
          )}
          <div className="fr-row fr-bottom">
            {index > 0 && (
              <button className="fr-link" onClick={() => go(index - 1)}>
                <ArrowLeft size={15} />
                上一步
              </button>
            )}
            <span className="fr-grow" />
            {controls}
          </div>
        </section>
      </fieldset>
    );
  return (
    <fieldset disabled={busy} className="fr" id="fr-top">
      {feedback}
      {shared() && (
        <section className="ws-card">
          <div className="fr-row">
            <strong>
              {user.org} · {user.name}
            </strong>
            {user.due && <span className="fr-error">请更新密码</span>}
            {tool('退出团队', () =>
              run(async () => {
                await filingApi('logout');
                setUser({});
                setRows([]);
                setUsers([]);
                select([]);
                show('');
              }),
            )}
          </div>
          <details>
            <summary>账户设置</summary>
            <form className="fr-row" onSubmit={(e) => account('password', e)}>
              <input type="password" name="current" placeholder="当前密码" required />
              <input required name="password" type="password" placeholder="新密码，至少 12 位" />
              <button className="button secondary">修改密码</button>
            </form>
            {user.role === 'admin' && (
              <>
                <form className="fr-row" onSubmit={(e) => account('settings', e)}>
                  <label>
                    模板版本标识 <input required name="tag" defaultValue={user.tag} />
                  </label>
                  <label>
                    改密提醒天数{' '}
                    <input required type="number" name="days" defaultValue={user.days} min={1} max={365} />
                  </label>
                  <button className="button secondary">保存设置</button>
                </form>
                <form className="fr-row" onSubmit={(e) => account('create', e)}>
                  <input name="org" required placeholder="企业编号" />
                  <input required name="name" placeholder="账号" />
                  <input name="password" required type="password" placeholder="初始密码" />
                  <select name="role">
                    <option value="operator">运营商</option>
                    <option value="reviewer">核查员</option>
                  </select>
                  <button className="button primary">新增账号</button>
                </form>
                {tool('查询账号', () => run(async () => setUsers(await filingApi('users'))))}
                {users.map((u) => (
                  <p key={u.name}>
                    {u.org} · {u.name} · {u.role}{' '}
                    {u.role !== 'admin' &&
                      tool(u.disabled ? '启用' : '停用', () =>
                        run(async () => {
                          await filingApi('toggle', { name: u.name });
                          setUsers(await filingApi('users'));
                        }),
                      )}
                  </p>
                ))}
              </>
            )}
          </details>
        </section>
      )}
      <section className="ws-card">
        <div className="fr-row">
          <h3>运营商排放报告</h3>
          <span className="fr-grow" />
          {tool(help ? '收起说明' : '填报指南', () => guide(!help))}
        </div>
        <p>
          {shared()
            ? '团队库按企业授权。'
            : session()
              ? user.org +
                ' · ' +
                roles[user.role] +
                (write ? ' · 报告在本机加密保存。' : ' · 只读查看本企业已提交的报告。')
              : '免登录 · 资料保存在当前浏览器，与账号资料分开。'}
          {!shared() && (
            <button className="fr-link" onClick={() => navTo('accounts')}>
              {session() ? '账号管理' : '登录或管理账号'} →
            </button>
          )}
        </p>
        <OfficialTemplates />
        {help && (
          <div className="fr-banner">
            先关联设施，再按工艺填报产品和排放源。可在同一浏览器导入 ERP 导出的 JSON，参考示例字段，真实数据请去掉
            demo 字段。导入仅建立新草稿。 CN 是八位商品编码，UN/LOCODE 是设施所在地代码，EORI
            用于识别申报人。选择“全量校验”后点击问题定位，生成 Word 会保留版本。
            <a href="https://eur-lex.europa.eu/eli/reg_impl/2025/2547/oj/eng" target="_blank" rel="noreferrer">
              {' '}
              查看附件 IV 原文 ↗
            </a>
          </div>
        )}
        {write && (
          <div className="fr-row">
            <button className="button primary" onClick={() => open(fresh())}>
              <FilePlus2 size={16} />
              新建完整报告
            </button>
            <button className="button secondary" onClick={() => open(fresh(types[1]))}>
              <Files size={16} />
              新建简明报告
            </button>
            <button className="button secondary" onClick={() => open(fromCalculation(input, result, config))}>
              {result?.products?.length ? '从实际值核算带入' : '带入当前核算资料'}
            </button>
            {tool('试填铝制品示例', () => open(example()))}
            {tool('体验智能复核', () => open(example(), undefined, true))}
            <label className="button secondary ws-upload">
              导入 ERP 数据
              <input
                aria-label="导入 ERP 数据"
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  void run(async () => {
                    if (file.size > 2000000) throw Error('导入文件不能超过 2 MB');
                    const data = importFiling(JSON.parse(await file.text()));
                    if (session()) await recordEvent('导入 ERP 数据');
                    open(data);
                  });
                }}
              />
            </label>
            {tool('下载导入示例', () => {
              const a = document.createElement('a');
              a.download = 'CBAM-ERP.json';
              const sample: any = example();
              a.href = URL.createObjectURL(
                new Blob([JSON.stringify(sample, null, 2)], { type: 'application/json' }),
              );
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 30000);
            })}
          </div>
        )}
      </section>
      <section className="ws-card">
        <div className="fr-row">
          <h3>报告列表 · {visible.length}</h3>
          <span className="fr-grow" />
          <input
            type="search"
            placeholder="搜索运营商或设施"
            value={filter.q || ''}
            onChange={(e) => setFilter({ ...filter, q: e.target.value })}
          />
          {['period', 'type', 'status'].map((k, i) => (
            <select
              aria-label={k}
              key={k}
              value={filter[k] || ''}
              onChange={(e) => setFilter({ ...filter, [k]: e.target.value })}
            >
              <option value="">{['全部年度', '报告类型', '全部状态'][i]}</option>
              {[Array.from(new Set(rows.map((r) => r.data.period))).filter(Boolean), types, states][i].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          ))}
          {write && (
            <button className="button secondary" disabled={!chosen.length} onClick={() => batch(chosen)}>
              批量导出 {chosen.length || ''}
            </button>
          )}
          {tool('刷新', () => run(refresh))}
        </div>
        <div className="ws-table">
          <table>
            <thead>
              <tr>
                {write && <th>选择</th>}
                <th>运营商 / 设施</th>
                <th>年度 · 类型</th>
                <th>状态</th>
                <th>最近操作</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {!visible.length && (
                <tr>
                  <td colSpan={6}>暂无匹配报告。可新建报告或试填铝制品示例。</td>
                </tr>
              )}
              {visible.map((r) => (
                <tr key={r.id}>
                  {write && (
                    <td>
                      <input
                        type="checkbox"
                        aria-label={'选择 ' + titleOf(r.data)}
                        disabled={!r.versions.length || r.status === '暂存'}
                        checked={selected.includes(r.id)}
                        onChange={(e) =>
                          select(e.target.checked ? [...selected, r.id] : selected.filter((x) => x !== r.id))
                        }
                      />
                    </td>
                  )}
                  <td>
                    <strong>{r.data.operator || '未填运营商'}</strong>
                    <br />
                    {r.data.facility || '未填设施'}
                    {r.data.demo && ' · 示例'}
                    {user.role === 'admin' && ' · ' + r.org}
                  </td>
                  <td>
                    {r.data.period} · {r.data.type}
                  </td>
                  <td>
                    <span className="fr-state">{r.status}</span>
                  </td>
                  <td>{stamp(r.updated)}</td>
                  <td>
                    <div className="fr-row">
                      {write &&
                        ['暂存', '待提交', '已驳回'].includes(r.status) &&
                        tool('编辑', () => open(r.data, r))}
                      {write && tool('复制', () => open({ ...r.data, syncSource: undefined, period: '' }))}
                      {write &&
                        r.data.type === types[0] &&
                        tool('转简明', () => open(linkedSummary(r.data, null, r.id)))}
                      {tool('查看报告', () =>
                        run(async () => {
                          if (session()) await recordEvent('查看报告', r.id);
                          show(r.id);
                          requestAnimationFrame(() =>
                            document.getElementById('review-panel')?.scrollIntoView({ block: 'start' }),
                          );
                        }),
                      )}
                      {write && tool('版本与记录', () => show(history === r.id ? '' : r.id))}
                      {write && !!r.versions.length && r.status !== '暂存' && tool('下载', () => batch([r]))}
                      {review && r.status === '已提交' && (
                        <>
                          {tool('驳回', () => {
                            const reason = prompt('请填写驳回意见');
                            if (reason?.trim())
                              void run(async () => {
                                await act(r, '驳回', { reason });
                              });
                          })}
                          {tool('归档', () => {
                            if (confirm('归档后不可修改，确认归档？'))
                              void run(async () => {
                                await act(r, '归档');
                              });
                          })}
                        </>
                      )}
                      {write &&
                        ((r.status === '暂存' && !r.everSubmitted) ||
                          (user.role === 'admin' && r.everSubmitted)) &&
                        tool(
                          '删除',
                          () => {
                            if (confirm('确认删除此报告及保留版本？'))
                              void run(async () => {
                                await act(r, '删除');
                              });
                          },
                          true,
                        )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {opened && (
          <div className="fr-section" id="review-panel" style={{ scrollMarginTop: 100 }}>
            <div className="fr-row">
              <History size={16} />
              <strong>{titleOf(opened.data)}</strong>
              {tool('关闭', () => show(''))}
            </div>
            <div className="fr-review">
              {opened.data.reviewSummary && (
                <div className="fr-banner">
                  <strong>核算摘要</strong>
                  <p>
                    {facts(opened.data)}
                    {opened.data.reviewSummary}
                  </p>
                </div>
              )}
              {layout(opened.data).map((step: any) => (
                <details key={step.title} open={!write}>
                  <summary>{step.title}</summary>
                  {step.sections.map((b: any) => (
                    <div key={b.title}>
                      <strong>{b.title}</strong>
                      {(b.key ? opened.data[b.key] || [] : [opened.data]).map((r: any, i: number) => (
                        <dl key={i}>
                          {b.fields(r).flatMap((f: any) => [
                            <dt key={f.key}>{f.label}</dt>,
                            <dd key={'v' + f.key}>
                              {String(r[f.key] ?? '无') || '无'}{' '}
                              {typeof f.hint === 'string' && f.kind === 'num' ? f.hint : ''}
                            </dd>,
                          ])}
                        </dl>
                      ))}
                    </div>
                  ))}
                </details>
              ))}
            </div>
            {write &&
              opened.versions.map((v: any, i: number) => (
                <p className="fr-row" key={i}>
                  V{i + 1} · {stamp(v.time)} · 填报人 {v.data.author} · 操作人 {v.name} · {v.template} ·{' '}
                  {v.filename}
                  {v.data.reviewSummary && (
                    <small>
                      核算摘要　{facts(v.data)}
                      {v.data.reviewSummary}
                    </small>
                  )}
                  {tool('下载此版', () => batch([opened], i))}
                  {write && tool('恢复为新草稿', () => open({ ...v.data, syncId: undefined }))}
                </p>
              ))}
            {write && (
              <details open>
                <summary>操作记录</summary>
                {[...opened.logs].reverse().map((x: any, i: number) => (
                  <p key={i}>
                    {stamp(x.time)} · {x.name} · {x.action} {x.note}{' '}
                    {x.fields?.length > 0 &&
                      ' · 变更项 ' + x.fields.map((k: string) => fieldTitles.get(k) || k).join('、')}
                  </p>
                ))}
              </details>
            )}
          </div>
        )}
      </section>
    </fieldset>
  );
}
