import { createRoot } from 'react-dom/client';
import Platform from '../app/platform';
import config from '../lib/config.json';
import '../app/globals.css';
import { pendingWrites, stillAuthorized } from './device-accounts.mjs';
const root = createRoot(document.getElementById('root')!);
let instance = 0;
const render = () => root.render(<Platform key={++instance} initial={config} />);
window.addEventListener('cbam-session', render);
window.addEventListener('beforeunload', (e) => {
  if (pendingWrites()) {
    e.preventDefault();
    e.returnValue = '';
  }
});
render();

import '../app/workspace.css';

async function validateLogin() {
  if (!(await stillAuthorized())) window.location.reload();
}
if (typeof window.BroadcastChannel === 'function') {
  const channel = new BroadcastChannel('cbam-account-status');
  channel.onmessage = validateLogin;
}
window.addEventListener('focus', validateLogin);
