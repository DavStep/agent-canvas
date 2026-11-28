// node pair.mjs out.png "Title" "label1=path1" "label2=path2" ... : images side by side, scaled to one height.
import { chromium } from 'playwright';
import fs from 'node:fs';
const [out, title, ...items] = process.argv.slice(2);
const H = Number(process.env.H || 760);
const cells = items.map((it) => { const [label, file] = it.split('='); return `<figure><img src="data:image/${file.endsWith('jpg') ? 'jpeg' : 'png'};base64,${fs.readFileSync(file).toString('base64')}"><figcaption>${label}</figcaption></figure>`; }).join('');
const html = `<html><body style="margin:0;background:#0d0d0d;color:#ddd;font:14px -apple-system,sans-serif"><h1 style="font-size:16px;font-weight:600;margin:12px 16px 0">${title}</h1>
<div style="display:flex;gap:16px;padding:12px 16px 16px;align-items:flex-start">${cells}</div>
<style>figure{margin:0;display:flex;flex-direction:column;gap:6px}img{height:${H}px;width:auto;max-width:900px;object-fit:contain;object-position:top left;border:1px solid #333;background:#000}figcaption{color:#aaa}</style></body></html>`;
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 400, height: 400 } });
await p.setContent(html);
await p.waitForFunction(() => [...document.images].every((i) => i.complete));
await p.screenshot({ path: out, fullPage: true });
await b.close();
