import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const tmpDir = path.join(os.tmpdir(), 'chrome_debug_card_' + Date.now());
fs.mkdirSync(tmpDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9238',
  '--headless=new',
  `--user-data-dir=${tmpDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  'http://localhost:5173/'
]);

let ws = null;
let msgId = 1;
const pending = new Map();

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
  return res.result?.result?.value;
}

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function run() {
  await sleep(1500);
  const res = await fetch('http://127.0.0.1:9238/json/list');
  const list = await res.json();
  const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);

  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.id && pending.has(data.id)) {
      const { resolve } = pending.get(data.id);
      pending.delete(data.id);
      resolve(data);
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: 'http://localhost:5173/' });
  await sleep(1200);

  // Click guest
  await evalInPage(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Guest') || b.textContent.includes('invité'));
    if (btn) btn.click();
  })()`);
  await sleep(800);

  // Create plan with ts-jackson
  await evalInPage(`(async () => {
    const p = await fetch('/api/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Jackson Test Debug' })
    }).then(r => r.json());

    p.sessions = [{
      id: 'sess-debug',
      name: 'Jackson Session',
      type: 'tests',
      items: ['ts-jackson'],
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

  // Click tile
  await evalInPage(`(() => {
    const tile = document.querySelector('.grid .tile');
    if (tile) tile.click();
  })()`);

  await sleep(500);

  const cardHtml = await evalInPage(`(() => {
    const card = document.querySelector('.card');
    if (!card) return 'NO CARD';
    const svg = card.querySelector('svg');
    const badge = svg?.querySelector('rect');
    const text = svg?.querySelector('text');
    return {
      hasCard: true,
      hasSvg: !!svg,
      badgeX: badge?.getAttribute('x'),
      badgeY: badge?.getAttribute('y'),
      badgeW: badge?.getAttribute('width'),
      badgeH: badge?.getAttribute('height'),
      text: text?.textContent,
      fontSize: text?.getAttribute('fontSize'),
      textLength: text?.getAttribute('textLength'),
      innerHtml: card.innerHTML.slice(0, 400)
    };
  })()`);

  console.log('Card Inspection Result:', cardHtml);

  // Clean up
  await evalInPage(`(async () => {
    const plans = await fetch('/api/plans').then(r => r.json());
    for (const p of plans) {
      await fetch('/api/plans/' + p.id, { method: 'DELETE' });
    }
  })()`);

  ws.close();
  chrome.kill();
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.unlinkSync('debug_card.js');
  } catch {}
}

run().catch(console.error);

