import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { facts, localSummary, requestReview, reviewPacket } from '../lib/filing-review.mjs';

export function FilingReview({ data, versions, issues, go, apply, onReview }: any) {
  const previous = versions?.[versions.length - 1]?.data;
  const packet = useMemo(() => reviewPacket(data, issues, previous), [data, issues, previous]);
  const [result, show] = useState<any>(null),
    [error, fail] = useState(''),
    [waiting, wait] = useState(false);
  const [draft, change] = useState(data.reviewSummary || '');
  const active = useRef<AbortController | null>(null);
  const valid = !issues.some((x: any) => !x.warn);
  const proposal = result?.summary || (valid && result ? localSummary(data) : '');
  function cancel() {
    active.current?.abort();
    active.current = null;
    wait(false);
  }
  useEffect(() => {
    const reset = () => {
      active.current?.abort();
      active.current = null;
    };
    const hide = () => {
      reset();
      wait(false);
    };
    window.addEventListener('pagehide', hide);
    return () => {
      reset();
      window.removeEventListener('pagehide', hide);
    };
  }, [data, previous]);
  useEffect(() => {
    wait(false);
    show(null);
    fail('');
    change(data.reviewSummary || '');
  }, [data, previous]);
  async function review() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    fail('');
    show(null);
    const timer = setTimeout(() => controller.abort(), 90000);
    try {
      await onReview();
      if (controller.signal.aborted) return;
      const response = await requestReview(packet, controller.signal);
      if (active.current === controller) show(response);
    } catch (e: any) {
      if (active.current === controller) fail(controller.signal.aborted ? '复核超时，可稍后重试。' : e.message);
    } finally {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        wait(false);
      }
    }
  }
  function suggestion(x: any) {
    return (
      <button key={x.id} className="fr-issue" onClick={() => go(x.s, x.id)}>
        <strong>{x.label}</strong>
        <span>{x.text} →</span>
      </button>
    );
  }
  return (
    <section className="fr-ai" id="review-assistant" tabIndex={-1}>
      <div className="fr-row">
        <Sparkles size={18} aria-hidden />
        <h3>智能复核与报告摘要</h3>
        <small>可选 · 不影响本地校验及导出</small>
      </div>
      {packet.hints.length > 0 && (
        <div>
          <strong>本机提示</strong>
          {packet.hints.map(suggestion)}
        </div>
      )}
      {previous && (
        <div className="fr-deltas">
          <strong>与 V{versions.length} 对比</strong>
          {packet.body.changes?.map(({ id, from, to }: any) => {
            const target = packet.targets.get(id);
            return (
              <button className="fr-link" key={id} onClick={() => go(target.s, id)}>
                {target.label.split(' · ').pop()}　{from} → {to}
              </button>
            );
          })}
          {!packet.body.changes?.length && <small>可比的报告期、类型、行业、产量及排放等总量未变</small>}
        </div>
      )}
      <div className="fr-row fr-connect">
        <div className="fr-ai-info">
          <strong>DeepSeek V4 Pro</strong>
          <div>检查跨表异常、解释校验问题，并起草核算说明。</div>
        </div>
        {waiting ? (
          <button className="button secondary" onClick={cancel}>
            取消复核
          </button>
        ) : (
          <button className="button primary" onClick={review}>
            <Sparkles size={16} />
            一键智能复核
          </button>
        )}
      </div>
      <small>
        点击后将把下方业务数据通过平台复核服务发送至 CTAIGW。请先确认有权发送。每个 IP 每 10 分钟限 3
        次，全站每天限 50 次。
      </small>
      <details>
        <summary>预览发送数据 · 共 {Object.keys(packet.body.fields).length} 个字段</summary>
        <small>
          包含产量、排放、CN 编码、预设选项、校验提示和部分上版差异。未包含企业名称、地址、联系人或手写文本。
        </small>
        <pre>{JSON.stringify(packet.body, null, 2)}</pre>
      </details>
      <div role="status">
        {waiting
          ? '正在复核，请稍候。离开本步骤将停止等待结果。'
          : error && <span className="fr-error">{error}</span>}
      </div>
      {result && (
        <div className="fr-ai-result">
          <strong>模型建议 · 请人工核实</strong>
          {result.findings.length ? (
            result.findings.map(suggestion)
          ) : (
            <p>本次未返回可定位的建议，请继续核对本地校验清单。</p>
          )}
          {result.comparison && <p>上版变化　{result.comparison}</p>}
          {proposal ? (
            <>
              <p>
                {result.summary ? '模型草稿' : '本机草稿（按填报字段生成）'}　{proposal}
              </p>
              {valid && (
                <button className="fr-link" onClick={() => change(proposal)}>
                  填入下方草稿
                </button>
              )}
            </>
          ) : (
            <small>模型未提供合适的纯文字说明，已略过。</small>
          )}
        </div>
      )}
      {valid ? (
        <details open={!!data.reviewSummary || !!result}>
          <summary>Word 核算摘要 · {data.reviewSummary ? '已采用' : '未采用'}</summary>
          <p>{facts(data)}</p>
          <label className="fr-field">
            补充说明（可编辑）
            <textarea
              rows={3}
              maxLength={400}
              value={draft}
              onChange={(e) => change(e.target.value)}
              placeholder="可自行撰写，也可采用上方模型草稿。"
            />
          </label>
          <div className="fr-row">
            <button
              className="fr-link"
              disabled={waiting || !draft.trim() || draft.trim() === data.reviewSummary}
              onClick={() => apply(draft.trim())}
            >
              确认采用到 Word
            </button>
            {data.reviewSummary && (
              <button className="fr-link fr-danger" onClick={() => apply('')}>
                移除摘要
              </button>
            )}
            <small>数值来自本机核算。仅确认后的文字随报告保存，修改填报字段后需重新确认。</small>
          </div>
          {data.reviewSummary && draft.trim() !== data.reviewSummary && (
            <small>当前 Word 使用的说明　{data.reviewSummary}</small>
          )}
        </details>
      ) : (
        <small>请先修正本地校验错误，再确认 Word 摘要。</small>
      )}
    </section>
  );
}
