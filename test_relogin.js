import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const tmpDir = path.join(os.tmpdir(), 'chrome_test_logout_' + Date.now());
fs.mkdirSync(tmpDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9247',
  '--headless=new',
  `--user-data-dir=${tmpDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  'http://localhost:5173/'
]);

let ws = null;
let msgId = 1;
const pending = new Map();
const consoleErrors = [];

function send(method, params = {}) {
  const id = msgId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evalInPage(expr) {
  const res = await send('Runtime.evaluate', {
    expression: expr,
    awaitPromise: true,
    returnByValue: true
  });
  if (res.result?.exceptionDetails) {
    throw new Error('Eval failed: ' + JSON.stringify(res.result.exceptionDetails));
  }
  return res.result?.result?.value;
}

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function waitForSelector(sel, timeoutMs = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await evalInPage(`!!document.querySelector('${sel}')`);
    if (found) return true;
    await sleep(200);
  }
  throw new Error(`Timeout waiting for selector: ${sel}`);
}

async function run() {
  await sleep(1500);

  const res = await fetch('http://127.0.0.1:9247/json/list');
  const list = await res.json();
  const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);

  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(data.error);
      else resolve(data);
    } else if (data.method === 'Runtime.consoleAPICalled') {
      if (data.params.type === 'error') {
        const text = data.params.args.map(a => a.value || a.description).join(' ');
        if (!text.includes('favicon.ico')) consoleErrors.push(text);
      }
    } else if (data.method === 'Page.javascriptDialogOpening') {
      send('Page.handleJavaScriptDialog', { accept: true });
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');

  await send('Page.navigate', { url: 'http://localhost:5173/' });
  await waitForSelector('.auth-card');

  // Step 1: Register test user
  const email = `testuser_${Date.now()}@example.com`;
  console.log('Registering user:', email);

  await evalInPage(`(() => {
    const setVal = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    setVal(document.querySelector('input#reg-email'), '${email}');
    setVal(document.querySelector('input#reg-name'), 'Test Candidate');
    setVal(document.querySelector('input#reg-password'), 'password123');
    setVal(document.querySelector('input#reg-confirm-password'), 'password123');

    const form = document.querySelector('form.auth-form');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  })()`);

  await waitForSelector('aside');
  await sleep(1000);

  // Step 2: Create a plan via API as this authenticated user
  const planInfo = await evalInPage(`(async () => {
    const token = localStorage.getItem('rmt_study_auth_token');
    const p = await fetch('/api/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify({ name: 'Neurology Mastery' })
    }).then(r => r.json());

    p.sessions = [
      { id: 'sess-1', name: 'Cervical Spine Nerve Roots', type: 'tests', items: ['ts-cerv-distract', 'ts-spurling'], progress: {} },
      { id: 'sess-2', name: 'Upper Body Reflexes', type: 'skeleton', items: ['sk-clavicle'], progress: {} }
    ];

    await fetch('/api/plans/' + p.id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify(p)
    });

    window.location.reload();
    return p;
  })()`);

  await sleep(1500);
  await waitForSelector('.tabs button');

  // Check state before logout
  const beforeLogout = await evalInPage(`(() => {
    const plans = Array.from(document.querySelectorAll('nav button')).map(b => b.textContent.trim());
    const sessions = Array.from(document.querySelectorAll('.tabs button')).map(b => b.textContent.trim());
    return { plans, sessions };
  })()`);
  console.log('State BEFORE logout in UI:', beforeLogout);

  // Step 3: Click Logout button
  console.log('Logging out...');
  await evalInPage(`(() => {
    const logoutBtn = Array.from(document.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === 'Log out' || b.textContent.includes('🚪'));
    if (logoutBtn) logoutBtn.click();
  })()`);

  await waitForSelector('.auth-card');
  console.log('Logged out successfully.');

  // Check state when logged out: What does Guest mode see?
  console.log('Checking Guest mode after logout...');
  await evalInPage(`(() => {
    const guestBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Continue as Guest') || b.textContent.includes('invité'));
    if (guestBtn) guestBtn.click();
  })()`);

  await waitForSelector('aside');
  await sleep(1000);

  const guestView = await evalInPage(`(() => {
    const plans = Array.from(document.querySelectorAll('nav button')).map(b => b.textContent.trim());
    const sessions = Array.from(document.querySelectorAll('.tabs button')).map(b => b.textContent.trim());
    return { plans, sessions };
  })()`);
  console.log('Guest mode sees:', guestView);

  // Now log out of guest and log back in as the user
  console.log('Logging back in as user...');
  await evalInPage(`(() => {
    const logoutBtn = Array.from(document.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === 'Log out' || b.textContent.includes('🚪'));
    if (logoutBtn) logoutBtn.click();
  })()`);

  await waitForSelector('.auth-card');

  // Click Log In tab
  await evalInPage(`(() => {
    const tabs = Array.from(document.querySelectorAll('.auth-tab'));
    const loginTab = tabs.find(t => t.textContent.includes('Log In') || t.textContent.includes('Connexion'));
    if (loginTab) loginTab.click();
  })()`);

  await sleep(500);

  await evalInPage(`(() => {
    const setVal = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setVal(document.querySelector('input#login-email'), '${email}');
    setVal(document.querySelector('input#login-password'), 'password123');
    const form = document.querySelector('form.auth-form');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  })()`);

  await waitForSelector('aside');
  await sleep(1500);

  const userReLoginView = await evalInPage(`(() => {
    const plans = Array.from(document.querySelectorAll('nav button')).map(b => b.textContent.trim());
    const sessions = Array.from(document.querySelectorAll('.tabs button')).map(b => b.textContent.trim());
    const activePlan = document.querySelector('nav button.on')?.textContent.trim();
    const activeSession = document.querySelector('.tabs button.on')?.textContent.trim();
    return { plans, sessions, activePlan, activeSession };
  })()`);
  console.log('User after re-login sees:', userReLoginView);

  // Clean up
  const dbClean = JSON.parse(fs.readFileSync('server/db.json', 'utf8'));
  dbClean.users = dbClean.users.filter(u => u.email !== email);
  dbClean.plans = dbClean.plans.filter(p => p.name !== 'Neurology Mastery');
  fs.writeFileSync('server/db.json', JSON.stringify(dbClean, null, 1));

  ws.close();
  chrome.kill();
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.unlinkSync('test_relogin.js');
  } catch {}
}

run().catch((err) => {
  console.error(err);
  if (ws) ws.close();
  chrome.kill();
  process.exit(1);
});

