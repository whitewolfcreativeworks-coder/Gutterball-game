// Draw calls, triangles and frame time at spots on a course (headless, SwiftShader: compare, don't trust absolutes).
// SPOTS="world:at[:branch],..."  Q=medium
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const root = new URL('../dist/', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const port = 4280 + Math.floor(Math.random() * 100);
const server = createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname); const file = p === '/' ? 'index.html' : p;
  try { const f = await readFile(join(root, file)); res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }); res.end(f); } catch { res.writeHead(404); res.end(); }
}).listen(port);
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, protocolTimeout: 900000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-proxy-server'] });
for (const spec of (process.env.SPOTS ?? '').split(',').filter(Boolean)) {
  const [world, at, branch] = spec.split(':');
  const p = await browser.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  const t0 = Date.now();
  await p.goto(`http://127.0.0.1:${port}/?play=${world}&mode=keyboard&quality=${process.env.Q ?? 'medium'}&fixed=1&at=${at}&v=50${branch ? '&branch=' + branch : ''}`, { waitUntil: 'load', timeout: 600000 });
  await p.waitForFunction(() => window.__gutterball?.game?.run?.time > 0.3, { timeout: 900000, polling: 500 });
  const load = (Date.now() - t0) / 1000;
  const r = await p.evaluate(async () => {
    const g = window.__gutterball.game;
    const ts = [];
    await new Promise((res) => { let n = 0; const f = (t) => { ts.push(t); if (++n < 20) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    const info = g.renderer.info.render;
    let visMeshes = 0; g.scene.traverseVisible((o) => { if (o.isMesh) visMeshes++; });
    const dts = ts.slice(1).map((t, i) => t - ts[i]);
    // per top-level object: meshes in view and their triangles
    const cam = g.camera.cam; cam.updateMatrixWorld();
    const by = {};
    for (const top of g.scene.children) {
      let n = 0, tri = 0;
      top.traverseVisible((o) => { if (o.isMesh || o.isPoints || o.isLine) { n++; const geo = o.geometry; const ic = o.isInstancedMesh ? o.count : 1; tri += ((geo.index ? geo.index.count : geo.attributes.position?.count ?? 0) / 3) * ic; } });
      const key = top.name || top.type;
      if (top.name === 'world' || top.name.startsWith('track:wood') || top.name === 'track:ice') for (const ch of top.children) { let n2 = 0, t2 = 0; ch.traverseVisible((o) => { if (o.isMesh || o.isPoints) { n2++; const geo = o.geometry; t2 += ((geo.index ? geo.index.count : geo.attributes.position?.count ?? 0) / 3) * (o.isInstancedMesh ? o.count : 1); } }); const k2 = top.name + '/' + (ch.name || ch.type); by[k2] = by[k2] || { n: 0, tri: 0, k: 0 }; by[k2].n += n2; by[k2].tri += t2; by[k2].k++; }
      by[key] = by[key] || { n: 0, tri: 0, k: 0 }; by[key].n += n; by[key].tri += tri; by[key].k++;
    }
    return { by, calls: info.calls, tris: info.triangles, ms: dts.reduce((a, b) => a + b, 0) / dts.length, visMeshes, under: g.underground, track: g.run.ball.track.layout.id };
  });
  for (const [k, v] of Object.entries(r.by).sort((a, b) => b[1].tri - a[1].tri).slice(0, 12)) console.log(`   ${k} x${v.k}: ${v.n} meshes, ${(v.tri / 1000).toFixed(0)}k tris`);
  console.log(`${spec}: load ${load.toFixed(0)} s, ${r.track}${r.under ? ' (underground)' : ''}: ${r.calls} draw calls, ${(r.tris / 1000).toFixed(0)}k tris, ${r.visMeshes} visible meshes, ${r.ms.toFixed(0)} ms/frame`);
  await p.close();
}
await browser.close(); server.close();
