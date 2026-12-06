// Screenshot at a spot on a course: SHOTS="world:at:name[:wait[:ball]],..." (headless, slow on SwiftShader).
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const root = new URL('../dist/', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const port = 4180 + Math.floor(Math.random() * 100);
const server = createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname); const file = p === '/' ? 'index.html' : p;
  try { const f = await readFile(join(root, file)); res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }); res.end(f); } catch { res.writeHead(404); res.end(); }
}).listen(port);
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, protocolTimeout: 900000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-proxy-server'] });
for (const spec of (process.env.SHOTS ?? '').split(',').filter(Boolean)) {
  const [world, at, name, wait] = spec.split(':');
  const p = await browser.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  // BALL=rubber|wood (or a 5th field in the spec): which ball to ride
  { const ball = spec.split(':')[4] ?? process.env.BALL; if (ball) await p.evaluateOnNewDocument((b) => { try { localStorage.setItem('gb.ball', b); } catch {} }, ball); }
  // (a paid world plays straight away, as if bought in the purchase simulator, not its preview)
  if (world !== 'wood') {
    const sign = (str) => { let h = 0x811c9dc5; str = 'gutterball-dev-simulator-key|' + str; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };
    const productId = `com.gutterball.course.${world}`, grantedAt = 1700000000000, payload = `${world}|${productId}|${grantedAt}`;
    const ent = JSON.stringify([{ courseId: world, productId, source: 'simulated', grantedAt, receipt: `SIM.${payload}.${sign(payload)}` }]);
    await p.evaluateOnNewDocument((e) => { try { localStorage.setItem('gb.dev.simulatedEntitlements.v1', e); } catch {} }, ent);
  }
  await p.goto(`http://127.0.0.1:${port}/?play=${world}&mode=keyboard&quality=${process.env.Q ?? 'low'}&fixed=1&at=${at}&v=${process.env.V ?? 24}${spec.split(':')[5] ? '&branch=' + spec.split(':')[5] : ''}${process.env.AUTO ? '&auto=1' : ''}${process.env.INSANE ? '&insane=1' : ''}${process.env.BLOOM ? '&bloom=' + process.env.BLOOM : ''}`, { waitUntil: 'load', timeout: 600000 });
  if (process.env.DROP) {
    // knock the ball off the side of the gutter (to see the safety net catch it)
    await p.waitForFunction(() => window.__gutterball?.game?.run?.time > 0.05, { timeout: 900000, polling: 1000 });
    await p.evaluate(() => { const b = window.__gutterball.game.run.ball; b.v.addScaledVector(b.proj.R, 14).addScaledVector(b.proj.U, 9); });
  }
  // FINALE_T=3: wait until the finish machine has been running that long (seconds)
  if (process.env.FINALE_T) await p.waitForFunction((w) => (window.__gutterball?.game?.finale?.t ?? 0) > w, { timeout: 900000, polling: 500 }, Number(process.env.FINALE_T));
  else await p.waitForFunction((w) => window.__gutterball?.game?.run?.time > w, { timeout: 900000, polling: 1000 }, Number(wait ?? 0.8));
  if (process.env.HIDEUI) await p.evaluate(() => { for (const el of document.body.querySelectorAll('body > *:not(canvas)')) if (!el.querySelector('canvas')) el.style.visibility = 'hidden'; });
  await p.screenshot({ path: `screenshots/${name}.png` });
  console.log('shot', name);
  await p.close();
}
await browser.close(); server.close();
