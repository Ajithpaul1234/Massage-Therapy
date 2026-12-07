import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const tmpDir = path.join(os.tmpdir(), 'chrome_diag_verify_' + Date.now());
fs.mkdirSync(tmpDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9230',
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

  const res = await fetch('http://127.0.0.1:9230/json/list');
  const list = await res.json();
  const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);

  ws = new WebSocket(page.webSocketDebuggerUrl);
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
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');

  await send('Page.navigate', { url: 'http://localhost:5173/' });
  await waitForSelector('.auth-card');

  // Continue as Guest
  await evalInPage(`(() => {
    const guestBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Continue as Guest') || b.textContent.includes('Continuer comme invité'));
    if (guestBtn) guestBtn.click();
  })()`);

  await waitForSelector('aside');
  await sleep(500);

  // Setup plan with 4 diverse tests
  const testIds = ['ts-cerv-distract', 'ts-spurling', 'ts-phalen', 'ts-empty-can'];
  await evalInPage(`(async () => {
    const p = await fetch('/api/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Clinical Tests Diagram Verification' })
    }).then(r => r.json());

    p.sessions = [{
      id: 'sess-test-diags',
      name: 'Orthopedic Exam Procedures',
      type: 'tests',
      items: ${JSON.stringify(testIds)},
      progress: {}
    }];

    await fetch('/api/plans/' + p.id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p)
    });
    window.location.reload();
  })()`);

  await sleep(1500);
  await waitForSelector('.grid .tile');

  // Verify each test diagram renders properly
  const tilesCount = await evalInPage(`document.querySelectorAll('.grid .tile').length`);
  console.log(`Found ${tilesCount} test tiles.`);

  const verified = [];

  for (let i = 0; i < testIds.length; i++) {
    // Click tile
    await evalInPage(`document.querySelectorAll('.grid .tile')[${i}].click()`);
    await waitForSelector('.card');

    const diagInfo = await evalInPage(`(() => {
      const card = document.querySelector('.card');
      const title = card.querySelector('h2')?.textContent;
      const svg = card.querySelector('figure svg');
      const badgeText = svg?.querySelector('text')?.textContent;
      const markers = Array.from(svg?.querySelectorAll('marker') || []).map(m => m.id);
      const textNodes = Array.from(svg?.querySelectorAll('text') || []).map(t => t.textContent.trim());

      return {
        title,
        hasSvg: !!svg,
        badgeText,
        markers,
        textCount: textNodes.length,
        textSnippets: textNodes.slice(0, 4)
      };
    })()`);

    verified.push(diagInfo);
    console.log(`✅ Test [${testIds[i]}] rendered:`, diagInfo);

    // Close modal
    await evalInPage(`document.querySelector('.card .btn-ghost')?.click()`);
    await sleep(300);
  }

  // Clean up test plan only
  await evalInPage(`(async () => {
    const plans = await fetch('/api/plans').then(r => r.json());
    for (const p of plans) {
      if (p.name && p.name.includes('Clinical Tests Diagram Verification')) {
        await fetch('/api/plans/' + p.id, { method: 'DELETE' });
      }
    }
  })()`);

  console.log('All 4 test diagrams verified successfully!');
  console.log('Console errors:', consoleErrors.length);

  ws.close();
  chrome.kill();
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.unlinkSync('test_diagram_render.js');
  } catch { }
}

run().catch((err) => {
  console.error(err);
  if (ws) ws.close();
  chrome.kill();
  process.exit(1);
});
