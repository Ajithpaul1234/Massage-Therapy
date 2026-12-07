import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const tmpDir = path.join(os.tmpdir(), 'chrome_rmt_test_' + Date.now());
fs.mkdirSync(tmpDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9222',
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

async function waitForSelector(sel, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const found = await evalInPage(`!!document.querySelector(${JSON.stringify(sel)})`);
      if (found) return true;
    } catch {}
    await sleep(200);
  }
  const html = await evalInPage(`document.body.innerHTML`);
  throw new Error(`Timeout waiting for selector "${sel}". Body HTML was: ${html.slice(0, 300)}`);
}

async function run() {
  console.log('Connecting to Chrome...');
  let pageWsUrl = null;
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch('http://127.0.0.1:9222/json/list');
      const list = await res.json();
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) {
        pageWsUrl = page.webSocketDebuggerUrl;
        break;
      }
    } catch {
      await sleep(300);
    }
  }

  if (!pageWsUrl) throw new Error('Chrome page target failed to start');
  console.log('Chrome connected, Page WebSocket URL:', pageWsUrl);

  ws = new WebSocket(pageWsUrl);
  await new Promise(r => ws.onopen = r);

  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(data.error);
      else resolve(data);
    } else if (data.method === 'Runtime.consoleAPICalled') {
      const type = data.params.type;
      const text = data.params.args.map(a => a.value || a.description).join(' ');
      if (type === 'error') {
        console.error('[BROWSER CONSOLE ERROR]:', text);
        consoleErrors.push(text);
      } else {
        console.log('[BROWSER CONSOLE]:', text);
      }
    } else if (data.method === 'Runtime.exceptionThrown') {
      const desc = data.params.exceptionDetails?.exception?.description || data.params.exceptionDetails?.text;
      console.error('[BROWSER EXCEPTION]:', desc);
      consoleErrors.push(desc);
    } else if (data.method === 'Network.responseReceived') {
      const resp = data.params.response;
      if (resp.status >= 400) {
        console.error(`[HTTP ${resp.status}]:`, resp.url);
      }
    } else if (data.method === 'Page.javascriptDialogOpening') {
      // Auto-accept confirm dialogs
      send('Page.handleJavaScriptDialog', { accept: true });
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');

  console.log('Navigating to http://localhost:5173...');
  const navRes = await send('Page.navigate', { url: 'http://localhost:5173' });
  console.log('Navigate response:', navRes);
  await sleep(2000);
  const info = await evalInPage(`({
    url: window.location.href,
    title: document.title,
    root: document.getElementById('root')?.innerHTML
  })`);
  console.log('Initial page info:', info);

  // If Auth page is showing, continue as guest for regression flow
  await evalInPage(`(() => {
    const guestBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Continue as Guest') || b.textContent.includes('Continuer comme invité'));
    if (guestBtn) guestBtn.click();
  })()`);

  await waitForSelector('input[placeholder="New study session name"]');
  console.log('App loaded and study session input is present.');

  // 1. Create a study session
  console.log('\n--- Step 1: Create a study session ---');
  const createRes = await evalInPage(`(() => {
    const input = document.querySelector('input[placeholder="New study session name"]');
    if (!input) return { ok: false, err: 'no study session input' };
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, "Massage Therapy Course");
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const form = input.closest('form');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    return { ok: true };
  })()`);
  console.log('Create study session:', createRes);
  await waitForSelector('form.inline');
  console.log('Study session created and plan view loaded.');

  // 2. Add Muscles session (upper body)
  console.log('\n--- Step 2: Add Muscles session (upper body) ---');
  const addSessRes = await evalInPage(`(() => {
    const form = document.querySelector('form.inline');
    if (!form) return { ok: false, err: 'no AddSession form' };
    const nameInput = form.querySelector('input[placeholder*="Session name"]');
    const typeSelect = form.querySelector('select[aria-label="Session type"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(nameInput, "Upper Body Muscles");
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    typeSelect.value = "muscles";
    typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  })()`);
  console.log('Configured AddSession form:', addSessRes);
  await sleep(300);

  const submitSessRes = await evalInPage(`(() => {
    const form = document.querySelector('form.inline');
    const regionSelect = form.querySelector('select[aria-label="Muscle region"]');
    if (regionSelect) {
      regionSelect.value = "upper";
      regionSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    return { ok: true, regionFound: !!regionSelect };
  })()`);
  console.log('Submit session:', submitSessRes);
  await waitForSelector('.picker');
  console.log('Session added and item picker loaded.');

  // 3. Pick items
  console.log('\n--- Step 3: Pick items ---');
  const pickRes = await evalInPage(`(() => {
    const items = Array.from(document.querySelectorAll('.picker input[type="checkbox"]'));
    if (items.length === 0) return { ok: false, count: 0 };
    // Check first two items
    items[0].click();
    items[1].click();
    // Click Done adding
    const doneBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Done adding'));
    if (doneBtn) doneBtn.click();
    return { ok: true, totalItemsAvailable: items.length };
  })()`);
  console.log('Picked items result:', pickRes);
  await waitForSelector('.grid .tile');
  console.log('Tiles rendered in grid.');

  // 4. Open a card
  console.log('\n--- Step 4: Open a card ---');
  const openCardRes = await evalInPage(`(() => {
    const tiles = Array.from(document.querySelectorAll('.grid .tile'));
    if (tiles.length === 0) return { ok: false, err: 'no tiles in grid' };
    tiles[0].click();
    return { ok: true, tileName: tiles[0].textContent };
  })()`);
  console.log('Open card result:', openCardRes);
  await waitForSelector('.card');
  console.log('Card modal opened.');

  // Check card content
  const cardDetails = await evalInPage(`(() => {
    const card = document.querySelector('.card');
    if (!card) return null;
    const title = card.querySelector('h2')?.textContent;
    const diagram = card.querySelector('figure svg') ? 'SVG Diagram' : null;
    return { title, diagram };
  })()`);
  console.log('Card modal loaded:', cardDetails);

  // 5. Upload an image
  console.log('\n--- Step 5: Upload an image & credit ---');
  const uploadRes = await evalInPage(`(() => {
    const card = document.querySelector('.card');
    if (!card) return { ok: false, err: 'no card' };
    const creditInput = card.querySelector('input[placeholder*="Image credit"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(creditInput, "Public Domain - Gray's Anatomy");
    creditInput.dispatchEvent(new Event('input', { bubbles: true }));
    
    // Simulate image upload via data URL
    const testDataUrl = "<svg xmlns='http://www.w3.org/2000/svg' width='100' height='100'><circle cx='50' cy='50' r='40' fill='red'/></svg>";
    
    const fileInput = card.querySelector('input[type="file"]');
    const dt = new DataTransfer();
    const file = new File([testDataUrl], "test.svg", { type: "image/svg+xml" });
    dt.items.add(file);
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  })()`);
  console.log('Upload initiated:', uploadRes);
  await waitForSelector('.card img');
  console.log('Image element rendered in card modal.');

  const cardImageStatus = await evalInPage(`(() => {
    const img = document.querySelector('.card img');
    const caption = document.querySelector('.card figcaption')?.textContent;
    return { hasImage: !!img, caption, srcStart: img?.src?.slice(0, 30) };
  })()`);
  console.log('Card image status:', cardImageStatus);

  // Close card
  await evalInPage(`document.querySelector('.card .x').click()`);
  await sleep(500);

  // 6. Add a second session and delete it
  console.log('\n--- Step 6: Add a second session and delete it ---');
  await evalInPage(`(() => {
    const form = document.querySelector('form.inline');
    const nameInput = form.querySelector('input[placeholder*="Session name"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(nameInput, "Session to Delete");
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  })()`);
  await sleep(1000);

  const deleteSessRes = await evalInPage(`(() => {
    const delBtn = Array.from(document.querySelectorAll('button.danger')).find(b => b.textContent.includes('Delete session'));
    if (!delBtn) return { ok: false, err: 'no delete session button' };
    delBtn.click();
    return { ok: true };
  })()`);
  console.log('Delete session:', deleteSessRes);
  await sleep(1000);

  // 7. Reload page and check persistence
  console.log('\n--- Step 7: Reload the page and check persistence ---');
  await send('Page.reload');
  await waitForSelector('nav button.on');
  await waitForSelector('.grid .tile');
  console.log('Page reloaded, active plan and session tiles found.');

  const persistenceCheck = await evalInPage(`(() => {
    const activePlanBtn = document.querySelector('nav button.on');
    const activeTab = document.querySelector('.tabs button.on');
    const tiles = Array.from(document.querySelectorAll('.grid .tile')).map(t => t.textContent);
    return {
      activePlan: activePlanBtn?.textContent,
      activeSession: activeTab?.textContent,
      tiles
    };
  })()`);
  console.log('Persistence check on reload:', persistenceCheck);

  // Verify the uploaded image also survived reload
  const openTileRes = await evalInPage(`(() => {
    const tile = document.querySelector('.grid .tile');
    if (!tile) return { ok: false, err: 'no tile' };
    tile.click();
    return { ok: true };
  })()`);
  console.log('Open tile on reload:', openTileRes);
  await waitForSelector('.card');

  const reloadedCard = await evalInPage(`(() => {
    const img = document.querySelector('.card img');
    const caption = document.querySelector('.card figcaption')?.textContent;
    return { hasImage: !!img, caption, srcStart: img?.src?.slice(0, 30) };
  })()`);
  console.log('Card image after reload:', reloadedCard);

  console.log('\n--- Console Errors Check ---');
  console.log('Total console errors during entire flow:', consoleErrors.length);
  if (consoleErrors.length > 0) {
    console.error('Errors encountered:', consoleErrors);
  }

  const success = (
    persistenceCheck.activePlan === "Massage Therapy Course" &&
    persistenceCheck.activeSession === "Upper Body Muscles" &&
    persistenceCheck.tiles.length === 2 &&
    reloadedCard.hasImage &&
    consoleErrors.length === 0
  );

  console.log('\n=======================================');
  console.log('PHASE 1 FLOW VERIFICATION RESULT:', success ? 'PASSED ✅' : 'FAILED ❌');
  console.log('=======================================');

  // Clean up created test plan and test image so db.json remains pristine for the user
  try {
    const plansRes = await fetch('http://localhost:4000/api/plans');
    const plansList = await plansRes.json();
    for (const p of plansList) {
      if (p.name.includes('Massage Therapy Course')) {
        await fetch(`http://localhost:4000/api/plans/${p.id}`, { method: 'DELETE' });
      }
    }
    const imgRes = await fetch('http://localhost:4000/api/images');
    const imgs = await imgRes.json();
    for (const k of Object.keys(imgs)) {
      await fetch(`http://localhost:4000/api/images/${k}`, { method: 'DELETE' });
    }
    console.log('Cleaned up test data in db.json.');
  } catch (err) {
    console.warn('Cleanup warning:', err.message);
  }

  chrome.kill();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  process.exit(success ? 0 : 1);
}

run().catch(err => {
  console.error('Test script exception:', err);
  chrome.kill();
  process.exit(1);
});
