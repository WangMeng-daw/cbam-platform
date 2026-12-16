import { DurableObject } from 'cloudflare:workers';
import { reserve, validate } from './guard.mjs';
import { model, system, parseReview } from '../lib/filing-review.mjs';

export class ReviewQuota extends DurableObject {
  async take(client) {
    return this.ctx.storage.transaction(async (tx) => {
      const next = reserve(await tx.get('quota'), client, Date.now());
      if (next.error) return next.error;
      await tx.put('quota', next);
      return '';
    });
  }
}
const origin = 'https://wangmeng-daw.github.io';
const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
  Vary: 'Origin',
  'X-Content-Type-Options': 'nosniff',
};
const reply = (status, error) => Response.json({ error }, { headers, status });
async function anonymous(ip, key) {
  const bytes = new TextEncoder();
  const salt = await crypto.subtle.importKey('raw', bytes.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const hash = await crypto.subtle.sign('HMAC', salt, bytes.encode('cbam-limit:' + ip));
  return Array.from(new Uint8Array(hash).slice(0, 16), (n) => n.toString(16).padStart(2, '0')).join('');
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname !== '/review' || url.search) return reply(404, 'path');
    if (req.headers.get('Origin') !== origin) return reply(403, 'origin');
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'POST') return reply(405, 'method');
    if (req.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return reply(415, 'type');
    const size = Number(req.headers.get('Content-Length'));
    if (!size || size > 160000) return reply(413, 'size');
    let data;
    try {
      const raw = await req.text();
      if (raw.length > 48000) return reply(413, 'size');
      data = validate(JSON.parse(raw));
    } catch {
      return reply(400, 'input');
    }
    const ip = req.headers.get('CF-Connecting-IP');
    if (!env.DEEPSEEK_API_KEY || !ip) return reply(503, 'setup');
    try {
      const bucket = env.LIMITS.get(env.LIMITS.idFromName('site'));
      const denied = await bucket.take(await anonymous(ip, env.DEEPSEEK_API_KEY));
      if (denied) return reply(429, denied);
    } catch {
      return reply(503, 'quota');
    }
    let stage = 'connection';
    try {
      const response = await fetch('https://ai.ctaigw.cn/v1/chat/completions', {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(80000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.DEEPSEEK_API_KEY },
        body: JSON.stringify({
          model,
          stream: false,
          temperature: 0,
          max_tokens: 3200,
          thinking: { type: 'disabled' },
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: JSON.stringify(data) },
          ],
        }),
      });
      if (!response.ok) return reply(502, 'upstream_' + response.status);
      stage = 'envelope';
      const choice = (await response.json()).choices[0];
      if (choice.finish_reason !== 'stop' || choice.message.refusal) return reply(502, 'incomplete');
      const content = choice.message.content;
      if (typeof content !== 'string' || content.length > 24000 || content.includes(env.DEEPSEEK_API_KEY))
        return reply(502, 'content');
      const targets = new Map(
        [...Object.keys(data.fields), ...data.checks.map((x) => x[0])].map((id) => [id, { id }]),
      );
      stage = 'format';
      const output = parseReview(content, { targets, body: data });
      if (JSON.stringify(output).includes(env.DEEPSEEK_API_KEY)) return reply(502, 'content');
      return Response.json(output, { headers });
    } catch {
      return reply(502, stage);
    }
  },
};
