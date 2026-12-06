// How long the game takes to start (headless Chrome, SwiftShader): node scripts/load-time.mjs dist
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const root = process.argv[2];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => { const p = decodeURIComponent(new URL(req.url, 'http://x').pathname); const file = p === '/' ? 'index.html' : p;
  try { const f = await readFile(join(root, file)); res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }); res.end(f); } catch { res.writeHead(404); res.end(); } }).listen(4199);
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, protocolTimeout: 900000, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-proxy-server'] });
const p = await browser.newPage();
await p.setViewport({ width: 1024, height: 768 });
p.on('console', (m) => { if (m.text().startsWith('LOADT')) console.log(m.text()); });
const t0 = Date.now();
await p.goto('http://127.0.0.1:4199/?quality=medium', { waitUntil: 'load', timeout: 600000 });
console.log('load event', Date.now() - t0);
await p.waitForFunction(() => document.querySelector('#menu, .menu, [data-screen=menu]') && getComputedStyle(document.querySelector('#menu, .menu, [data-screen=menu]')).display !== 'none', { timeout: 600000 }).catch(() => console.log('no menu selector'));
console.log('menu', Date.now() - t0);
await browser.close(); server.close();
