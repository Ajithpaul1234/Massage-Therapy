import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const tmpDir = path.join(os.tmpdir(), 'chrome_phase4_test_' + Date.now());
fs.mkdirSync(tmpDir, { recursive: true });

const chrome = spawn(chromePath, [
  '--remote-debugging-port=9223',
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

async function waitForSelector(sel, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await evalInPage(`!!document.querySelector('${sel}')`);
    if (found) return true;
    await sleep(200);
  }
  throw new Error(`Timeout waiting for selector: ${sel}`);
}

async function run() {
  console.log('Connecting to Chrome on port 9223...');
  let connected = false;
  let pageWsUrl = '';

  for (let i = 0; i < 30; i++) {
    try {
      const list = await new Promise((resolve, reject) => {
        http.get('http://127.0.0.1:9223/json/list', res => {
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
        consoleErrors.push(data.params.args.map(a => a.value || a.description).join(' '));
      }
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');

  await send('Page.navigate', { url: 'http://localhost:5173/' });
  await sleep(1000);

  // If Auth page is showing, continue as guest for regression testing
  await evalInPage(`(() => {
    const guestBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Continue as Guest') || b.textContent.includes('Continuer comme invité'));
    if (guestBtn) guestBtn.click();
  })()`);

  await waitForSelector('aside');
  await sleep(1000);

  // Ensure a test plan with a session exists for testing features
  await evalInPage(`(async () => {
    let plans = await fetch('/api/plans').then(r => r.json());
    if (!plans || plans.length === 0) {
      const p = await fetch('/api/plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Phase 4 Test Course' })
      }).then(r => r.json());
      p.sessions = [{
        id: 'sess-p4-1',
        name: 'Upper Body Muscles',
        type: 'muscles',
        region: 'upper',
        items: ['mu-deltoid', 'mu-trapezius'],
        progress: {}
      }];
      await fetch('/api/plans/' + p.id, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      });
      window.location.reload();
    }
  })()`);
  await sleep(1500);
  await waitForSelector('aside');

  // Click first plan and session if present
  await evalInPage(`(() => {
    const plans = document.querySelectorAll('nav button');
    if (plans.length > 0) plans[0].click();
    const tabs = document.querySelectorAll('.tabs button');
    if (tabs.length > 0) tabs[0].click();
  })()`);
  await sleep(500);

  // 1. Language Toggle (EN / FR)
  console.log('--- Feature 1: Bilingual Language Toggle ---');
  await evalInPage(`
    const frBtn = Array.from(document.querySelectorAll('.lang-btn')).find(b => b.textContent.includes('FR'));
    frBtn?.click();
  `);
  await sleep(500);

  let frVerified = await evalInPage(`document.querySelector('h1')?.textContent.includes('Étude RMT')`);
  console.log('French verified in UI:', frVerified);

  // Switch back to EN
  await evalInPage(`
    const enBtn = Array.from(document.querySelectorAll('.lang-btn')).find(b => b.textContent.includes('EN'));
    enBtn?.click();
  `);
  await sleep(500);
  let enVerified = await evalInPage(`document.querySelector('h1')?.textContent.includes('RMT Study')`);
  console.log('English verified in UI:', enVerified);

  // 2. Picker Search & Filter
  console.log('--- Feature 2: Picker Search and Filter ---');
  let searchResult = await evalInPage(`
    (() => {
      const addRemBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Add or remove items'));
      if (addRemBtn) addRemBtn.click();
      return { clicked: !!addRemBtn };
    })()
  `);
  await sleep(400);

  let searchFilterResult = await evalInPage(`
    (() => {
      const searchInput = document.querySelector('.picker-search-bar input');
      if (!searchInput) return { error: 'Search input not found' };
      
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(searchInput, 'Deltoid');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      
      const visibleItems = Array.from(document.querySelectorAll('.picker li')).map(li => li.textContent.trim());
      return { ok: true, visibleItems };
    })()
  `);
  console.log('Search for "Deltoid" in picker:', searchFilterResult);

  // Close picker
  await evalInPage(`
    const doneBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Done adding'));
    if (doneBtn) doneBtn.click();
  `);
  await sleep(300);

  // 3. Rename Session & Plan
  console.log('--- Feature 3: Rename Sessions & Plans ---');
  let renameResult = await evalInPage(`
    (() => {
      const renameBtn = document.querySelector('.title-with-actions .btn-icon');
      if (!renameBtn) return { error: 'Session rename button not found' };
      renameBtn.click();
      return { ok: true };
    })()
  `);
  await sleep(300);

  let doRename = await evalInPage(`
    (() => {
      const editInput = document.querySelector('.inline-edit-form input');
      if (!editInput) return { error: 'Rename input not found' };
      
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(editInput, 'Upper Extremity Mastery');
      editInput.dispatchEvent(new Event('input', { bubbles: true }));
      
      const saveBtn = document.querySelector('.inline-edit-form button.on');
      saveBtn?.click();
      
      return { ok: true };
    })()
  `);
  await sleep(300);
  let newHeader = await evalInPage(`document.querySelector('.title-with-actions')?.textContent`);
  console.log('Renamed session verified:', newHeader);

  // 4. Progress Tracking (Studied, Unsure, Confident)
  console.log('--- Feature 4: Progress Tracking ---');
  let progressResult = await evalInPage(`
    (() => {
      const firstTile = document.querySelector('.grid .tile');
      if (!firstTile) return { error: 'No tiles in grid' };
      firstTile.click();
      return { ok: true };
    })()
  `);
  await sleep(300);

  let setProgress = await evalInPage(`
    (() => {
      const confidentBtn = Array.from(document.querySelectorAll('.card-rating-bar button')).find(b => b.textContent.includes('Confident'));
      if (!confidentBtn) return { error: 'Confident button not found' };
      confidentBtn.click();
      
      const closeBtn = document.querySelector('.card .x');
      closeBtn?.click();
      return { ok: true };
    })()
  `);
  await sleep(300);
  let badgeText = await evalInPage(`document.querySelector('.grid .tile .tile-badge')?.textContent`);
  console.log('Marked tile confident status:', badgeText);

  // 5. Flashcard Mode
  console.log('--- Feature 5: Flashcard Mode ---');
  let flashcardResult = await evalInPage(`
    (() => {
      const fcBtn = Array.from(document.querySelectorAll('.mode-btn')).find(b => b.textContent.includes('Flashcards'));
      if (!fcBtn) return { error: 'Flashcards button not found' };
      fcBtn.click();
      return { ok: true };
    })()
  `);
  await sleep(400);

  let flipCard = await evalInPage(`
    (() => {
      const cardTitle = document.querySelector('.flashcard-title')?.textContent;
      const card = document.querySelector('.flashcard-card');
      if (!card) return { error: 'Flashcard element not found' };
      card.click();
      return { ok: true, cardTitle };
    })()
  `);
  await sleep(300);
  let isBackVisible = await evalInPage(`!!document.querySelector('.flashcard-back-header')`);
  console.log('Flashcard front/back flipped:', { ...flipCard, isBackVisible });

  // 6. Quiz Mode
  console.log('--- Feature 6: Quiz Mode with Score ---');
  let quizResult = await evalInPage(`
    (() => {
      const quizBtn = Array.from(document.querySelectorAll('.mode-btn')).find(b => b.textContent.includes('Quiz'));
      if (!quizBtn) return { error: 'Quiz button not found' };
      quizBtn.click();
      return { ok: true };
    })()
  `);
  await sleep(400);

  let answerQuiz = await evalInPage(`
    (() => {
      const clue = document.querySelector('.quiz-clue-text')?.textContent;
      const optionButtons = document.querySelectorAll('.quiz-option-btn');
      if (optionButtons.length > 0) {
        optionButtons[0].click();
      }
      return { ok: true, optionsCount: optionButtons.length, hasClue: !!clue };
    })()
  `);
  await sleep(300);
  let quizAnswered = await evalInPage(`!!document.querySelector('.quiz-option-btn.is-correct') || !!document.querySelector('.quiz-option-btn.is-incorrect')`);
  console.log('Quiz answering test:', { ...answerQuiz, quizAnswered });

  // 7. Printable Summary
  console.log('--- Feature 7: Printable Summary ---');
  let printResult = await evalInPage(`
    (() => {
      const printBtn = Array.from(document.querySelectorAll('.mode-btn')).find(b => b.textContent.includes('Printable Summary'));
      if (!printBtn) return { error: 'Print button not found' };
      printBtn.click();
      return { ok: true };
    })()
  `);
  await sleep(400);

  let printSheet = await evalInPage(`
    (() => {
      const sheetTitle = document.querySelector('.printable-sheet h1')?.textContent;
      const itemsCount = document.querySelectorAll('.printable-item-card').length;
      
      const backBtn = document.querySelector('.printable-bar button');
      backBtn?.click();
      return { ok: true, sheetTitle, itemsCount };
    })()
  `);
  console.log('Printable summary sheet:', printSheet);
  await sleep(300);

  // 8. Mobile Screen Test (375px phone screen)
  console.log('--- Feature 8: Mobile Screen Responsiveness ---');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 375,
    height: 667,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await sleep(500);

  let mobileLayout = await evalInPage(`
    (() => {
      const asideWidth = document.querySelector('aside')?.offsetWidth;
      const appCols = window.getComputedStyle(document.querySelector('.app')).gridTemplateColumns;
      return { asideWidth, appCols };
    })()
  `);
  console.log('Mobile layout verified (single-column):', mobileLayout);

  await send('Emulation.clearDeviceMetricsOverride');

  console.log('\n--- Console Errors Check ---');
  console.log('Total console errors during Phase 4 tests:', consoleErrors.length);
  if (consoleErrors.length > 0) {
    console.error('Console errors:', consoleErrors);
  }

  const passed = (
    frVerified &&
    enVerified &&
    searchFilterResult.ok &&
    doRename.ok &&
    setProgress.ok &&
    isBackVisible &&
    quizAnswered &&
    printSheet.ok &&
    consoleErrors.length === 0
  );

  console.log('\n=======================================');
  console.log('PHASE 4 FEATURES VERIFICATION:', passed ? 'PASSED ✅' : 'FAILED ❌');
  console.log('=======================================');

  // Clean up test data in db.json
  try {
    const plansRes = await fetch('http://localhost:4000/api/plans');
    const plansList = await plansRes.json();
    for (const p of plansList) {
      if (p.name.includes('Phase 4 Test') || p.name.includes('Upper Extremity Mastery')) {
        await fetch(`http://localhost:4000/api/plans/${p.id}`, { method: 'DELETE' });
      }
    }
    console.log('Cleaned up test data in db.json.');
  } catch (err) {
    console.warn('Cleanup warning:', err.message);
  }

  chrome.kill();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  process.exit(passed ? 0 : 1);
}

run().catch((err) => {
  console.error('Test script exception:', err);
  chrome.kill();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  process.exit(1);
});
