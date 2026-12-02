import http from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import { build } from 'esbuild';
import { runPageDevice } from '../../electron/runPageDevice.ts';

export async function runFrameSite() {
  const bundle = await build({ entryPoints: [path.join(import.meta.dirname, 'board.tsx')], bundle: true, write: false, outdir: 'fixture',
    format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.svg':'dataurl', '.png':'empty', '.webp':'empty' } });
  const page = (phone: boolean) => (phone ? '<meta name="viewport" content="width=device-width,initial-scale=1">' : '') + `<style>
    *{box-sizing:border-box}body{margin:0;background:#f1eee6;color:#24392e;font:16px system-ui}main{padding:26px}h1{font-size:2.2em;margin:6px 0 20px}
    .view{font:14px monospace;color:#5d675d}article{padding:18px 0;border-bottom:1px solid #c6cbbc}header{background:#254d41;color:white;padding:24px}
    button{border:0;border-radius:8px;padding:10px 18px;background:#254d41;color:white;font:inherit}b{display:inline-block;min-width:28%}
    </style><header>${phone ? 'Field journal' : 'Continuous integration'}</header><main><div class="view"></div><h1>${phone ? 'Trail log' : 'Build history'}</h1>
    <button onclick="this.textContent='Saved'">Save view</button>${Array.from({length:16}, (_,i)=>'<article><b>'+(phone ? ['Pine ridge','Lake crossing','Summit lookout'][i%3] : 'Build #'+(128-i))+'</b> '+(phone ? (1.4+i*.3).toFixed(1)+' km' : 'Passed · main')+'</article>').join('')}</main>
    <script>function measure(){document.querySelector('.view').textContent=innerWidth+' × '+innerHeight+' CSS px'}measure();onresize=measure;
    onload=()=>parent.postMessage((${runPageDevice.toString()})(),location.origin)</script>`;
  const server = http.createServer((req, res) => {
    const file = bundle.outputFiles.find(f => req.url === '/' + path.basename(f.path));
    if (file) { res.setHeader('Content-Type', file.path.endsWith('.js') ? 'text/javascript' : 'text/css'); res.end(file.contents); return; }
    res.setHeader('Content-Type','text/html; charset=utf-8');
    if (req.url === '/trail' || req.url === '/builds') { res.end('<!doctype html>'+page(req.url === '/trail')); return; }
    res.end('<!doctype html><meta charset="utf-8"><title>Run preview test build</title><link rel="stylesheet" href="/board.css"><style>.workspace{width:100vw;height:100vh}.board{transform-origin:0 0}#native{position:fixed;overflow:hidden;z-index:8}</style><div id="root"></div><div id="native" hidden></div><script type="module" src="/board.js"></script>');
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing fixture port');
  return { url: 'http://127.0.0.1:' + address.port, close: () => { server.closeAllConnections(); server.close(); } };
}
