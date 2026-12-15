import { useEffect, useState } from 'react';
import { ShieldCheck, Building2, Eye, LogOut } from 'lucide-react';
import {
  session,
  initialized,
  setup,
  login,
  logout,
  directory,
  manage,
  selectCompany,
  auditLog,
} from '../browser/device-accounts.mjs';
import './accounts.css';

export const roles: Record<string, string> = { admin: '平台管理员', operator: '企业运营商', reviewer: '核查员' };
export function reloadAccount(page = 'accounts') {
  window.history.replaceState(null, '', window.location.pathname + window.location.search + '#' + page);
  window.dispatchEvent(new Event('cbam-session'));
}
const pwdHelp = '12–128 位，包含大小写字母、数字及特殊字符';
export default function Accounts({ go }: any) {
  const user = session(),
    admin = user?.role === 'admin';
  const [ready, setReady] = useState<boolean>(),
    [list, setList] = useState<any>({ users: [], orgs: [] }),
    [busy, wait] = useState(false);
  const [msg, notice] = useState(''),
    [error, fail] = useState(''),
    [tab, show] = useState(admin ? '用户管理' : '修改密码'),
    [reset, setReset] = useState(''),
    [logs, setLogs] = useState<any[]>([]);
  async function refresh() {
    setReady(await initialized());
    if (session()?.role === 'admin') {
      setList(await directory());
      if (tab === '操作日志') setLogs(await auditLog());
    }
  }
  useEffect(() => {
    refresh().catch((e) => fail(e.message));
  }, [tab]);
  async function run(fn: () => Promise<any>, success = '') {
    if (busy) return;
    wait(true);
    notice('');
    fail('');
    try {
      await fn();
      await refresh();
      notice(success);
    } catch (e: any) {
      fail(e.message || '无法完成此操作，请检查浏览器存储');
    } finally {
      wait(false);
    }
  }
  function submit(e: any, action: string) {
    e.preventDefault();
    const form = e.currentTarget,
      values: any = Object.fromEntries(new FormData(form));
    void run(
      async () => {
        if ('repeat' in values && values.repeat !== values.password) throw Error('两次输入的密码不一致');
        if (action === 'login' || action === 'setup') {
          if (action === 'setup') await setup(values.name, values.password, values.org);
          else await login(values.name, values.password);
          reloadAccount(session()?.role === 'admin' ? 'accounts' : 'filings');
          return;
        }
        await manage(action, values);
        if (action !== '设置') form.reset();
        setReset('');
        if (action === 'password' || action === '设置') reloadAccount();
      },
      action === 'password' ? '密码已修改' : action + '成功',
    );
  }
  const passwords = (
    <>
      <label>
        新密码
        <input
          name="password"
          type="password"
          required
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
        />
        <small>{pwdHelp}</small>
      </label>
      <label>
        确认密码
        <input name="repeat" type="password" required autoComplete="new-password" />
      </label>
    </>
  );
  const submitButton = (s: string) => (
    <button className="button primary" type="submit">
      {s}
    </button>
  );
  const detail = (
    <section className="ws-card">
      <h3>本机权限范围</h3>
      {[
        [ShieldCheck, '平台管理员', '按企业切换工作区，管理账号、模板与系统设置，处理驳回和归档。'],
        [Building2, '企业运营商', '维护本企业的设施、核算与报告，可修改、导出和提交。'],
        [Eye, '核查员', '只读查看授权企业当前已提交的报告。'],
      ].map(([Icon, title, text]: any) => (
        <div className="ac-role" key={title}>
          <Icon size={21} />
          <div>
            <strong>{title}</strong>
            <div>{text}</div>
          </div>
        </div>
      ))}
      <p>账号与加密资料仅保存在此浏览器。清除网站数据会导致资料丢失。请保管管理员密码，登录后交接设备前先退出。</p>
    </section>
  );
  return (
    <fieldset disabled={busy} className="fr ac">
      {error && (
        <div role="alert" className="fr-error fr-banner">
          {error}
        </div>
      )}
      {msg && (
        <div role="status" className="fr-banner">
          {msg}
        </div>
      )}
      {!user ? (
        <div className="ac-columns">
          <section className="ws-card">
            {ready === undefined ? (
              <div>正在读取本机账号…</div>
            ) : (
              <>
                <h3>{ready ? '登录本机账号' : '首次设置 · 创建本机管理员'}</h3>
                <p>
                  {ready
                    ? '登录后会打开对应的企业资料库。'
                    : '管理员仅管理本浏览器的账号。原有免登录资料继续单独保留。'}
                </p>
                <form key={String(ready)} onSubmit={(e) => submit(e, ready ? 'login' : 'setup')}>
                  {!ready && (
                    <label>
                      首家企业名称
                      <input name="org" required placeholder="输入企业全称" maxLength={80} />
                    </label>
                  )}
                  <label>
                    {ready ? '账号' : '管理员账号'}
                    <input name="name" required maxLength={80} autoComplete="username" />
                  </label>
                  {ready ? (
                    <label>
                      密码
                      <input type="password" name="password" required autoComplete="current-password" />
                    </label>
                  ) : (
                    passwords
                  )}
                  {submitButton(ready ? '登录' : '创建管理员并登录')}
                </form>
                <button className="fr-link" onClick={() => go('filings')}>
                  继续使用免登录报告库 →
                </button>
              </>
            )}
          </section>
          {detail}
        </div>
      ) : (
        <>
          <section className="ws-card">
            <div className="fr-row">
              <h3>{user.name}</h3>
              <span className="fr-state">{roles[user.role]}</span>
              <strong>{user.org}</strong>
              <span className="fr-grow" />
              <button className="button secondary" onClick={() => go('filings')}>
                进入报告库
              </button>
              <button
                className="fr-link"
                onClick={() =>
                  run(async () => {
                    await logout();
                    reloadAccount();
                  })
                }
              >
                <LogOut size={15} />
                退出账号
              </button>
            </div>
            {user.due && <div className="fr-banner fr-error">已达到改密提醒周期，请更新密码。</div>}
            {admin && (
              <div className="ac-switch">
                <label>
                  当前企业
                  <select
                    aria-label="切换企业"
                    value={user.org}
                    onChange={(e) => {
                      const org = e.target.value;
                      void run(async () => {
                        await selectCompany(org);
                        reloadAccount();
                      });
                    }}
                  >
                    {list.orgs.map((x: string) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                <form className="fr-row" onSubmit={(e) => submit(e, '新增企业')}>
                  <input aria-label="新增企业名称" required name="org" placeholder="新企业名称" maxLength={80} />
                  {submitButton('新增企业')}
                </form>
              </div>
            )}
          </section>
          <section className="ws-card">
            <nav className="ac-tabs">
              {(admin ? ['用户管理', '模板与系统设置', '操作日志', '修改密码'] : ['修改密码']).map((x) => (
                <button
                  key={x}
                  aria-current={tab === x ? 'page' : undefined}
                  onClick={() => {
                    show(x);
                    notice('');
                    fail('');
                  }}
                >
                  {x}
                </button>
              ))}
            </nav>
            {tab === '修改密码' && (
              <form onSubmit={(e) => submit(e, 'password')}>
                <label>
                  当前密码
                  <input name="current" type="password" required autoComplete="current-password" />
                </label>
                {passwords}
                {submitButton('保存新密码')}
              </form>
            )}
            {admin && tab === '用户管理' && (
              <>
                <form
                  key={reset}
                  className="ac-fields"
                  onSubmit={(e) => submit(e, reset ? '重设密码' : '新增账号')}
                >
                  <label>
                    账号
                    <input
                      name="name"
                      defaultValue={reset}
                      readOnly={!!reset}
                      required
                      autoComplete="off"
                      maxLength={80}
                    />
                  </label>
                  {!reset && (
                    <>
                      <label>
                        角色
                        <select name="role">
                          <option value="operator">企业运营商</option>
                          <option value="reviewer">核查员（只读）</option>
                        </select>
                      </label>
                      <label>
                        授权企业
                        <select name="org" key={list.orgs.length} defaultValue={user.org} required>
                          {list.orgs.map((x: string) => (
                            <option key={x}>{x}</option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                  {passwords}
                  <div className="fr-row">
                    {submitButton(reset ? '重设密码' : '新增账号')}
                    {reset && (
                      <button type="button" className="fr-link" onClick={() => setReset('')}>
                        取消
                      </button>
                    )}
                  </div>
                </form>
                <div className="ws-table">
                  <table>
                    <thead>
                      <tr>
                        {['账号', '角色', '授权企业', '状态', '操作'].map((x) => (
                          <th key={x}>{x}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>{user.name}</td>
                        <td>平台管理员</td>
                        <td>全部企业</td>
                        <td>当前登录</td>
                        <td>—</td>
                      </tr>
                      {list.users.map((u: any) => (
                        <tr key={u.name}>
                          <td>{u.name}</td>
                          <td>{roles[u.role]}</td>
                          <td>{u.org}</td>
                          <td>{u.disabled ? '已停用' : '正常'}</td>
                          <td>
                            <div className="fr-row">
                              <button className="fr-link" onClick={() => setReset(u.name)}>
                                重设密码
                              </button>
                              <button
                                className="fr-link"
                                onClick={() =>
                                  run(
                                    () => manage(u.disabled ? '启用' : '停用', { name: u.name }),
                                    '账号状态已更新',
                                  )
                                }
                              >
                                {u.disabled ? '启用' : '停用'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {admin && tab === '模板与系统设置' && (
              <form onSubmit={(e) => submit(e, '设置')}>
                <label>
                  模板版本
                  <input name="tag" defaultValue={user.tag} required maxLength={60} />
                </label>
                <label>
                  完整报告标题
                  <input name="fullTitle" defaultValue={user.fullTitle} required maxLength={60} />
                </label>
                <label>
                  简明报告标题
                  <input name="shortTitle" defaultValue={user.shortTitle} required maxLength={60} />
                </label>
                <label>
                  改密提醒周期（天）
                  <input type="number" min="1" max="365" name="days" defaultValue={user.days} required />
                </label>
                <small>新标题和版本仅用于后续生成的文件，历史版本保留原有标题。</small>
                {submitButton('保存设置')}
              </form>
            )}
            {admin && tab === '操作日志' && (
              <div className="ws-table">
                <table>
                  <thead>
                    <tr>
                      {['时间', '企业', '账号', '操作', '对象'].map((x) => (
                        <th key={x}>{x}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((l, i) => (
                      <tr key={i}>
                        <td>{new Date(l.at).toLocaleString('zh-CN')}</td>
                        <td>{l.org}</td>
                        <td>{l.actor}</td>
                        <td>{l.action}</td>
                        <td>{l.target}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {detail}
        </>
      )}
    </fieldset>
  );
}
