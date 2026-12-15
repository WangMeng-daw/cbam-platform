import {session,deviceReport} from './device-accounts.mjs';
import { transition } from '../lib/filing-actions.mjs';
export const shared = () => !!document.querySelector('meta[name="cbam-team"]');
const request = (q) =>
  new Promise((resolve, reject) => {
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
let opening;
function connect() {
  if (!opening)
    opening = (async () => {
      const q = indexedDB.open('cbam-filings-v1', 1);
      q.onupgradeneeded = () => {
        q.result.createObjectStore('rows');
        q.result.createObjectStore('keys');
      };
      const db = await request(q);
      const fresh = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
      ]);
      const store = db.transaction('keys', 'readwrite').objectStore('keys');
      let key = await request(store.get('local'));
      if (!key) {
        await request(store.add(fresh, 'local'));
        key = fresh;
      }
      return { db, key };
    })();
  return opening;
}
const codec = new TextEncoder();
const local = { name: '本机', role: 'local', org: '本机' };
export async function filingApi(action, body = {}, config = {}) {
  if (shared()) {
    const response = await fetch('/filings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Filing': '1' },
      body: JSON.stringify({ ...body, action }),
    });
    const obj = await response.json();
    if (!response.ok) throw Error(obj.error || '服务暂时不可用');
    return obj;
  }
  if (session()) return action==='session'?session():deviceReport(action,body,config);
  if (action === 'session') return local;
  const { db, key } = await connect();
  const unpack = async (r) =>
    JSON.parse(
      new TextDecoder().decode(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: r.iv, additionalData: codec.encode(r.id) },
          key,
          r.bytes,
        ),
      ),
    );
  const store = db.transaction('rows').objectStore('rows');
  if (action === 'list')
    return (await Promise.all((await request(store.getAll())).map(unpack))).filter((r) => !r.deleted);
  const current = await request(store.get(body.id));
  const old = current ? await unpack(current) : null;
  const next = transition(old, { ...body, action }, { ...local, name: body.data?.author || '本机' }, config);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: codec.encode(next.id) },
    key,
    codec.encode(JSON.stringify(next)),
  );
  const tx = db.transaction('rows', 'readwrite'),
    rows = tx.objectStore('rows');
  const latest = await request(rows.get(next.id));
  if (latest?.rev !== current?.rev) throw Error('另一窗口已更新本报告，请重新加载');
  rows.put({ id: next.id, rev: next.rev, iv, bytes }, next.id);
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  return next;
}
