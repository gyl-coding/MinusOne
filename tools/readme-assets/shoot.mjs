// README 截图生成：离屏渲染 design/index.html，抓取各状态（2x devicePixelRatio）
// 依赖：npm i playwright-core，且本机已安装 Chrome
// 用法：node shoot.mjs   → 输出到 .workbuddy/tmp-assets/
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const url = 'file:///' + path.join(root, 'design/index.html').replace(/\\/g, '/');
const out = path.join(root, '.workbuddy/tmp-assets');
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const click = (page, sel) => page.evaluate(s => document.querySelector(s)?.click(), sel);

/** 打开页面、隐藏调试浮层、打开面板 */
async function open(w, h) {
  const ctx = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  await page.goto(url);
  await page.waitForTimeout(1300);
  await page.evaluate(() => document.getElementById('hint')?.remove());
  await page.evaluate(() => document.getElementById('panel')?.classList.add('open'));
  await page.waitForTimeout(700);
  return { ctx, page };
}

// ---------- 1) 头图：1200x1000 桌面，删掉最下面两块让面板一屏铺满 ----------
{
  const { ctx, page } = await open(1200, 1000);
  await click(page, '#btnEdit');
  await page.waitForTimeout(600);
  for (const cls of ['w-note', 'w-remind']) {
    await page.evaluate(c => document.querySelector('.' + c)?.querySelector('.w-remove')?.click(), cls);
    await page.waitForTimeout(400);
  }
  await click(page, '#btnDone');
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(out, 'hero-1200.png') });
  await ctx.close();
}

// ---------- 2) 完整面板（深色 / 浅色） ----------
{
  const { ctx, page } = await open(1100, 1520);
  await page.screenshot({ path: path.join(out, 'full-dark.png') });
  await page.evaluate(() => { document.body.dataset.theme = 'light'; });
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(out, 'full-light.png') });
  await ctx.close();
}

await browser.close();
console.log('screenshots ->', out);
