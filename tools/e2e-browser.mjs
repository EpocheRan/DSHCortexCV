import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
      const rel = urlPath === '/' ? 'workbench/index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.resolve(ROOT, rel);
      if (!fullPath.startsWith(ROOT) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind static server'));
        return;
      }
      resolve({ server, port: addr.port });
    });
  });
}

async function waitForDevToolsWs(port, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for headless browser DevTools on port ${port}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.seq = 1;
    this.pending = new Map();
    this.errors = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const detail = msg.params?.exceptionDetails;
        this.errors.push(detail?.exception?.description ?? detail?.text ?? 'Unknown runtime exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ');
        this.errors.push(`console.error: ${text}`);
      }
    });
  }

  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalJs(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    }
    return res.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function main() {
  const browserBin = findBrowserExecutable();
  if (!browserBin) {
    console.log('[E2E SKIP] No Chrome/Edge binary found.');
    return;
  }

  const { server, port } = await startStaticServer();
  const debugPort = 19222 + Math.floor(Math.random() * 500);
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cv-cdp-'));

  const child = spawn(
    browserBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--window-size=1440,900',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  let cdp = null;
  try {
    const wsUrl = await waitForDevToolsWs(debugPort);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/workbench/index.html` });
    await new Promise((r) => setTimeout(r, 900));

    // 1. Verify initial boot, ORIGIN convergence, inline concepts, reticle aim lines, HiDPI canvas
    const initCheck = await cdp.evalJs(`(() => {
      const roots = document.querySelectorAll('.root-item').length;
      const existsTerms = document.querySelectorAll('.term-exists').length;
      const spawnTerms = document.querySelectorAll('.term-spawn').length;
      const leftAim = document.querySelectorAll('.reticle-aim-h-left').length;
      const rightAim = document.querySelectorAll('.reticle-aim-h-right').length;
      const canvas = document.querySelector('.local-optic-canvas');
      return {
        roots,
        existsTerms,
        spawnTerms,
        leftAim,
        rightAim,
        canvasW: canvas ? canvas.width : 0,
        canvasH: canvas ? canvas.height : 0,
        tier: document.querySelector('.dsh-right')?.dataset.tier,
      };
    })()`);

    assert.equal(initCheck.roots, 32, 'Left sidebar must converge to 32 ORIGIN roots');
    assert.ok(initCheck.existsTerms >= 2, 'Should render cyan existing concept highlights');
    assert.ok(initCheck.spawnTerms >= 1, 'Should render red dashed unspawned concept highlights');
    assert.equal(initCheck.leftAim, 1, 'Reticle must draw left micro horizontal aim line');
    assert.equal(initCheck.rightAim, 1, 'Reticle must draw right micro horizontal aim line');
    assert.ok(initCheck.canvasW > 0 && initCheck.canvasH > 0, 'HiDPI optical canvas must be active');
    assert.equal(initCheck.tier, 'md', 'Default 496px width must resolve to md tier');

    // 2. Click unspawned concept "事件视界" -> creates 0-turn node & updates dock
    const spawnCheck = await cdp.evalJs(`(async () => {
      const el = document.querySelector('.term-spawn[data-term="事件视界"]');
      el?.click();
      await new Promise(r => setTimeout(r, 120));
      return {
        dockName: document.querySelector('.dock-big-name')?.textContent,
        badge: document.querySelector('.dock-badge')?.textContent,
        hasPinKey: Boolean(document.querySelector('[data-act="pin"]')),
      };
    })()`);
    assert.equal(spawnCheck.dockName, '事件视界');
    assert.equal(spawnCheck.badge, '0轮待定');
    assert.equal(spawnCheck.hasPinKey, true);

    // 3. Pin node + open 8x8 -> 16x4 wafer drawer
    const drawerCheck = await cdp.evalJs(`(async () => {
      document.querySelector('[data-act="pin"]')?.click();
      document.querySelector('[data-act="toggle-drawer"]')?.click();
      await new Promise(r => setTimeout(r, 80));
      const cells = document.querySelectorAll('.wf-cell').length;
      const pinText = document.querySelector('[data-act="pin"]')?.textContent;
      document.querySelector('[data-act="close-drawer"]')?.click();
      return { cells, pinText };
    })()`);
    assert.equal(drawerCheck.cells, 64, 'Wafer drawer must render 64 slots');
    assert.equal(drawerCheck.pinText, '✓已固');

    // 3.5. Prune spawned branch -> must automatically return to and activate parent branch ("黑洞")
    const pruneCheck = await cdp.evalJs(`(async () => {
      document.querySelector('[data-act="prune"]')?.click();
      await new Promise(r => setTimeout(r, 120));
      return {
        dockName: document.querySelector('.dock-big-name')?.textContent,
        toast: document.querySelector('.crt-toast')?.textContent,
        activeCardId: document.querySelector('.node-group.is-active-node')?.getAttribute('data-node-id'),
      };
    })()`);
    assert.equal(pruneCheck.dockName, '黑洞', 'Pruning branch must automatically activate parent branch');
    assert.equal(pruneCheck.activeCardId, '黑洞', 'Active graph card must switch back to parent branch');
    assert.match(pruneCheck.toast ?? '', /已返回【黑洞】/);

    // 4. Test all 5 responsive tiers + power toggle OFF/ON
    const tierCheck = await cdp.evalJs(`(() => {
      const app = window.__CORTEX_APP__;
      const widths = [48, 240, 360, 496, 680];
      const tiers = widths.map((w) => {
        app.setRightWidth(w);
        return document.querySelector('.dsh-right')?.dataset.tier;
      });
      app.setRightWidth(496);
      app.setPowerEnabled(false);
      const offClass = document.querySelector('.cortex-root')?.classList.contains('kb-off');
      app.setPowerEnabled(true);
      const onClass = document.querySelector('.cortex-root')?.classList.contains('kb-on');
      return { tiers, offClass, onClass };
    })()`);
    assert.deepEqual(tierCheck.tiers, ['spine', 'xs', 'sm', 'md', 'xl']);
    assert.equal(tierCheck.offClass, true);
    assert.equal(tierCheck.onClass, true);

    // 5. Open Full-Screen Macro Array -> Wave Expand All -> Constellation Morph -> Neural Sweep -> Teleport
    const macroCheck = await cdp.evalJs(`(async () => {
      document.querySelector('[data-act="open-global"]')?.click();
      await new Promise(r => setTimeout(r, 150));
      const open = document.querySelector('.global-overlay')?.classList.contains('open');
      const sectors = document.querySelectorAll('.gl-sector-g').length;
      const bridges = document.querySelectorAll('.gl-cross-g').length;
      document.querySelector('[data-gl-act="expand-all"]')?.click();
      await new Promise(r => setTimeout(r, 420));
      document.querySelector('[data-gl-topo="constellation"]')?.click();
      document.querySelector('[data-gl-act="sweep"]')?.click();
      await new Promise(r => setTimeout(r, 160));
      const globalCanvas = document.querySelector('.global-optic-canvas');
      const gW = globalCanvas ? globalCanvas.width : 0;
      document.querySelector('[data-gl-act="teleport"]')?.click();
      await new Promise(r => setTimeout(r, 80));
      const closed = !document.querySelector('.global-overlay')?.classList.contains('open');
      return { open, sectors, bridges, gW, closed };
    })()`);
    assert.equal(macroCheck.open, true);
    assert.equal(macroCheck.sectors, 32);
    assert.equal(macroCheck.bridges, 7);
    assert.ok(macroCheck.gW > 0, 'Global HiDPI canvas must render');
    assert.equal(macroCheck.closed, true);

    assert.deepEqual(cdp.errors, [], `Expected zero browser console/runtime errors, got: ${cdp.errors.join('; ')}`);
    console.log('[E2E PASS] Real headless browser verification succeeded with 0 console/runtime errors!');
  } finally {
    cdp?.close();
    child.kill();
    await new Promise((r) => setTimeout(r, 250));
    server.close();
    try {
      fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Ignore transient Windows Chrome profile lock on temp dir
    }
  }
}

await main();
