import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const tmpDir = path.join(os.tmpdir(), 'chrome_auth_test_' + Date.now());
fs.mkdirSync(tmpDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9225',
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
  console.log('Connecting to Chrome on port 9225...');
  let connected = false;
  let pageWsUrl = '';

  for (let i = 0; i < 30; i++) {
    try {
      const list = await new Promise((resolve, reject) => {
        http.get('http://127.0.0.1:9225/json/list', res => {
          let data = '';
          res.on('data', chunk => data += chunk);
          res.on('end', () => resolve(JSON.parse(data)));
        }).on('error', reject);
      });
      const page = list.find(t => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) {
        pageWsUrl = page.webSocketDebuggerUrl;
        connected = true;
        break;
      }
    } catch {}
    await sleep(300);
  }

  if (!connected) throw new Error('Could not connect to Chrome debugging port');

  ws = new WebSocket(pageWsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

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
  await sleep(1500);

  // 1. Verify Register Page is displayed with required fields
  console.log('--- Step 1: Verify Register Page UI ---');
  await waitForSelector('.auth-card');
  const registerFields = await evalInPage(`(() => {
    const email = document.querySelector('input#reg-email');
    const password = document.querySelector('input#reg-password');
    const confirmPassword = document.querySelector('input#reg-confirm-password');
    const name = document.querySelector('input#reg-name');
    const rememberMe = document.querySelector('input[type="checkbox"]');
    const submitBtn = document.querySelector('button[type="submit"]');
    const tabs = Array.from(document.querySelectorAll('.auth-tab')).map(b => b.textContent.trim());
    return {
      hasEmail: !!email,
      hasPassword: !!password,
      hasConfirmPassword: !!confirmPassword,
      hasName: !!name,
      rememberMeChecked: rememberMe?.checked,
      submitText: submitBtn?.textContent.trim(),
      tabs
    };
  })()`);
  console.log('Register page elements:', registerFields);

  const step1Pass = (
    registerFields.hasEmail &&
    registerFields.hasPassword &&
    registerFields.hasConfirmPassword &&
    registerFields.hasName &&
    registerFields.rememberMeChecked === true
  );
  console.log('Step 1 Register Page UI:', step1Pass ? 'PASSED ✅' : 'FAILED ❌');

  // 2. Register a new candidate user
  console.log('\n--- Step 2: Register New Candidate ---');
  const candidateEmail = `alex_${Date.now()}@cmt-candidate.ca`;
  const candidateName = 'Alex Morgan, RMT Candidate';
  const candidatePass = 'ExamReady2026!';

  await evalInPage(`(() => {
    const setVal = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    setVal(document.querySelector('input#reg-email'), ${JSON.stringify(candidateEmail)});
    setVal(document.querySelector('input#reg-name'), ${JSON.stringify(candidateName)});
    setVal(document.querySelector('input#reg-password'), ${JSON.stringify(candidatePass)});
    setVal(document.querySelector('input#reg-confirm-password'), ${JSON.stringify(candidatePass)});

    const schoolInput = document.querySelector('input#reg-school');
    if (schoolInput) setVal(schoolInput, 'Atlantic College of Massage Therapy');

    const form = document.querySelector('form.auth-form');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  })()`);
  await sleep(1500);

  await waitForSelector('.aside-user-card');
  const userCardInfo = await evalInPage(`(() => {
    const name = document.querySelector('.aside-user-name')?.textContent.trim();
    const avatar = document.querySelector('.aside-user-avatar')?.textContent.trim();
    const tokenInStorage = localStorage.getItem('rmt_study_auth_token');
    return { name, avatar, hasToken: !!tokenInStorage };
  })()`);
  console.log('Logged in user card info:', userCardInfo);

  const step2Pass = (
    userCardInfo.name === candidateName &&
    userCardInfo.avatar === 'A' &&
    userCardInfo.hasToken
  );
  console.log('Step 2 Registration & Login:', step2Pass ? 'PASSED ✅' : 'FAILED ❌');

  // 3. View & Edit Profile Information
  console.log('\n--- Step 3: View & Edit Profile Information ---');
  await evalInPage(`(() => {
    const profileBtn = document.querySelector('.btn-profile-icon');
    if (profileBtn) profileBtn.click();
  })()`);
  await sleep(600);
  await waitForSelector('.profile-card');

  const profileData = await evalInPage(`(() => {
    const title = document.querySelector('.profile-info-header h2')?.textContent.trim();
    const email = document.querySelector('.profile-email')?.textContent.trim();
    const school = document.querySelector('input#prof-school')?.value;
    return { title, email, school };
  })()`);
  console.log('Profile modal loaded data:', profileData);

  // Edit notes in profile
  const saveProfileRes = await evalInPage(`(() => {
    const notesInput = document.querySelector('textarea#prof-notes');
    if (!notesInput) return { ok: false, err: 'no notes textarea' };
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(notesInput, 'Focusing on upper extremity and Magee page citations');
    notesInput.dispatchEvent(new Event('input', { bubbles: true }));

    const form = document.querySelector('form.profile-form');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    return { ok: true };
  })()`);
  await sleep(1000);

  const saveFeedback = await evalInPage(`(() => {
    return document.querySelector('.profile-saved-banner')?.textContent.trim();
  })()`);
  console.log('Profile save feedback:', saveFeedback);

  // Close profile modal
  await evalInPage(`(() => {
    const closeBtn = document.querySelector('.profile-card button.x');
    if (closeBtn) closeBtn.click();
  })()`);
  await sleep(500);

  const step3Pass = (
    profileData.title === candidateName &&
    profileData.email === candidateEmail &&
    saveProfileRes.ok &&
    saveFeedback?.includes('Profile information updated successfully')
  );
  console.log('Step 3 Profile Inspection & Save:', step3Pass ? 'PASSED ✅' : 'FAILED ❌');

  // 4. Remember Login Verification (Reload Page)
  console.log('\n--- Step 4: Verify "Remember Login" on Reload ---');
  await send('Page.reload');
  await sleep(2000);
  await waitForSelector('.aside-user-card');

  const reloadedUserInfo = await evalInPage(`(() => {
    const name = document.querySelector('.aside-user-name')?.textContent.trim();
    const tokenInStorage = localStorage.getItem('rmt_study_auth_token');
    return { name, hasToken: !!tokenInStorage };
  })()`);
  console.log('User status after page reload:', reloadedUserInfo);

  const step4Pass = (
    reloadedUserInfo.name === candidateName &&
    reloadedUserInfo.hasToken
  );
  console.log('Step 4 "Remember Login" persistence on reload:', step4Pass ? 'PASSED ✅' : 'FAILED ❌');

  // 5. Log Out
  console.log('\n--- Step 5: Log Out ---');
  await evalInPage(`(() => {
    const logoutBtn = Array.from(document.querySelectorAll('.btn-profile-icon'))[1];
    if (logoutBtn) logoutBtn.click();
  })()`);
  await sleep(1500);

  await waitForSelector('.auth-card');
  const loggedOutState = await evalInPage(`(() => {
    const token = localStorage.getItem('rmt_study_auth_token');
    const hasAuthCard = !!document.querySelector('.auth-card');
    return { token, hasAuthCard };
  })()`);
  console.log('Logged out state:', loggedOutState);

  const step5Pass = (
    !loggedOutState.token &&
    loggedOutState.hasAuthCard
  );
  console.log('Step 5 Log Out and token cleanup:', step5Pass ? 'PASSED ✅' : 'FAILED ❌');

  // Clean up candidate from server db.json
  const fs = await import('fs');
  const path = await import('path');
  const dbPath = path.resolve('server/db.json');
  const d = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  d.users = d.users.filter(u => u.email !== candidateEmail);
  d.tokens = {};
  fs.writeFileSync(dbPath, JSON.stringify(d, null, 1));
  console.log('\nCleaned up candidate test data from db.json.');

  chrome.kill();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}

  const overallSuccess = step1Pass && step2Pass && step3Pass && step4Pass && step5Pass && consoleErrors.length === 0;
  console.log('\n=======================================');
  console.log('BROWSER AUTH & PROFILE TEST:', overallSuccess ? 'PASSED ✅' : 'FAILED ❌');
  console.log('=======================================');
  process.exit(overallSuccess ? 0 : 1);
}

run().catch(err => {
  console.error('Browser auth test exception:', err);
  chrome.kill();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  process.exit(1);
});

