import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const tmpDir = path.join(os.tmpdir(), 'chrome_restore_img_test_' + Date.now());
fs.mkdirSync(tmpDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9227',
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
  console.log('Connecting to Chrome on port 9227...');
  let connected = false;
  let pageWsUrl = '';

  for (let i = 0; i < 30; i++) {
    try {
      const list = await new Promise((resolve, reject) => {
        http.get('http://127.0.0.1:9227/json/list', res => {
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
    } catch { }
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

  // If Auth page is showing, click Continue as Guest
  await evalInPage(`(() => {
    const guestBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Continue as Guest') || b.textContent.includes('Continuer comme invité'));
    if (guestBtn) guestBtn.click();
  })()`);

  await waitForSelector('aside');
  await sleep(500);

  // Setup a test plan and session
  console.log('--- Setting up test plan and session ---');
  await evalInPage(`(async () => {
    const p = await fetch('/api/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Image Toggle Test Plan' })
    }).then(r => r.json());

    p.sessions = [{
      id: 'sess-img-1',
      name: 'Treatments and Tests',
      type: 'tests',
      items: ['ts-cerv-distract'],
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

  // Open the card for Cervical Distraction Test
  console.log('\n--- Step 1: Open card modal ---');
  await evalInPage(`(() => {
    const tile = document.querySelector('.grid .tile');
    if (tile) tile.click();
  })()`);
  await waitForSelector('.card');
  console.log('Card modal opened.');

  // Step 2: Upload a custom image & save credit
  console.log('\n--- Step 2: Upload custom image and save ---');
  const dummySvg = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPScxMDAnIGhlaWdodD0nMTAwJz48Y2lyY2xlIGN4PSc1MCcgY3k9JzUwJyByPSc0MCcgZmlsbD0nZ3JlZW4nLz48L3N2Zz4=';
  const testCredit = 'Magee Orthopedic Physical Assessment, 6th ed.';

  await evalInPage(`(async () => {
    await fetch('/api/images/ts-cerv-distract', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        src: ${JSON.stringify(dummySvg)},
        credit: ${JSON.stringify(testCredit)},
        showDefault: false
      })
    });
    // Trigger image update in card
    const input = document.querySelector('input[aria-label="Image credit"]');
    if (input) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(testCredit)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`);

  // Reload card to verify image loaded
  await evalInPage(`(() => {
    document.querySelector('.card button.x')?.click();
  })()`);
  await sleep(400);
  await evalInPage(`(() => {
    document.querySelector('.grid .tile')?.click();
  })()`);
  await waitForSelector('.card img');

  const cardWithImg = await evalInPage(`(() => {
    const img = document.querySelector('.card img');
    const credit = document.querySelector('.card figcaption')?.textContent;
    const defaultBtn = Array.from(document.querySelectorAll('.image-action-buttons button')).find(b => b.textContent.includes('Use default diagram'));
    return {
      hasImage: !!img,
      credit,
      hasDefaultBtn: !!defaultBtn
    };
  })()`);
  console.log('Card with custom image:', cardWithImg);
  const step2Pass = cardWithImg.hasImage && cardWithImg.credit?.includes('Magee') && cardWithImg.hasDefaultBtn;
  console.log('Step 2 Custom Image Loaded:', step2Pass ? 'PASSED ✅' : 'FAILED ❌');

  // Step 3: Click "Use default diagram"
  console.log('\n--- Step 3: Click "Use default diagram" ---');
  await evalInPage(`(() => {
    const defaultBtn = Array.from(document.querySelectorAll('.image-action-buttons button')).find(b => b.textContent.includes('Use default diagram'));
    if (defaultBtn) defaultBtn.click();
  })()`);
  await sleep(600);

  const cardWithDefault = await evalInPage(`(() => {
    const svg = document.querySelector('.card svg');
    const img = document.querySelector('.card img');
    const statusBadge = document.querySelector('.diagram-status-badge')?.textContent;
    const restoreBtn = Array.from(document.querySelectorAll('.image-action-buttons button')).find(b => b.textContent.includes('Restore saved image'));
    const deleteBtn = Array.from(document.querySelectorAll('.image-action-buttons button')).find(b => b.textContent.includes('Delete custom image'));
    return {
      hasSvg: !!svg,
      hasImg: !!img,
      statusBadge,
      hasRestoreBtn: !!restoreBtn,
      hasDeleteBtn: !!deleteBtn
    };
  })()`);
  console.log('Card after switching to default diagram:', cardWithDefault);
  const step3Pass = (
    cardWithDefault.hasSvg &&
    !cardWithDefault.hasImg &&
    cardWithDefault.statusBadge?.includes('saved image preserved') &&
    cardWithDefault.hasRestoreBtn &&
    cardWithDefault.hasDeleteBtn
  );
  console.log('Step 3 Default Diagram with Restore Option:', step3Pass ? 'PASSED ✅' : 'FAILED ❌');

  // Step 4: Click "Restore saved image"
  console.log('\n--- Step 4: Click "Restore saved image" ---');
  await evalInPage(`(() => {
    const restoreBtn = Array.from(document.querySelectorAll('.image-action-buttons button')).find(b => b.textContent.includes('Restore saved image'));
    if (restoreBtn) restoreBtn.click();
  })()`);
  await sleep(600);

  const cardRestored = await evalInPage(`(() => {
    const img = document.querySelector('.card img');
    const credit = document.querySelector('.card figcaption')?.textContent;
    const defaultBtn = Array.from(document.querySelectorAll('.image-action-buttons button')).find(b => b.textContent.includes('Use default diagram'));
    return {
      hasImg: !!img,
      credit,
      hasDefaultBtn: !!defaultBtn
    };
  })()`);
  console.log('Card after restoring saved image:', cardRestored);
  const step4Pass = cardRestored.hasImg && cardRestored.credit?.includes('Magee') && cardRestored.hasDefaultBtn;
  console.log('Step 4 Custom Image Restored:', step4Pass ? 'PASSED ✅' : 'FAILED ❌');

  // Step 5: Test Permanent Delete of saved image
  console.log('\n--- Step 5: Switch to default diagram and permanently delete ---');
  await evalInPage(`(() => {
    const defaultBtn = Array.from(document.querySelectorAll('.image-action-buttons button')).find(b => b.textContent.includes('Use default diagram'));
    if (defaultBtn) defaultBtn.click();
  })()`);
  await sleep(400);

  await evalInPage(`(() => {
    const deleteBtn = Array.from(document.querySelectorAll('.image-action-buttons button')).find(b => b.textContent.includes('Delete custom image'));
    if (deleteBtn) deleteBtn.click();
  })()`);
  await sleep(600);

  const cardAfterDelete = await evalInPage(`(() => {
    const actionButtons = document.querySelector('.image-action-buttons');
    const svg = document.querySelector('.card svg');
    return {
      hasActionButtons: !!actionButtons,
      hasSvg: !!svg
    };
  })()`);
  console.log('Card after permanent delete:', cardAfterDelete);
  const step5Pass = !cardAfterDelete.hasActionButtons && cardAfterDelete.hasSvg;
  console.log('Step 5 Permanent Delete Cleanup:', step5Pass ? 'PASSED ✅' : 'FAILED ❌');

  // Clean up test plan
  await evalInPage(`(async () => {
    const plans = await fetch('/api/plans').then(r => r.json());
    for (const p of plans) {
      if (p.name.includes('Image Toggle Test Plan')) {
        await fetch('/api/plans/' + p.id, { method: 'DELETE' });
      }
    }
  })()`);

  chrome.kill();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }

  const overallSuccess = step2Pass && step3Pass && step4Pass && step5Pass && consoleErrors.length === 0;
  console.log('\n=======================================');
  console.log('IMAGE TOGGLE & RESTORE TEST:', overallSuccess ? 'PASSED ✅' : 'FAILED ❌');
  console.log('=======================================');
  process.exit(overallSuccess ? 0 : 1);
}

run().catch((err) => {
  console.error('Test script exception:', err);
  chrome.kill();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
  process.exit(1);
});
