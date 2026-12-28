// UI-04：多视口截图与横向溢出检查
// 用法：先 npm run preview（默认 4173），再 node scripts/viewport-shots.mjs
// 首次需要浏览器：npx playwright install chromium
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const base = process.env.PREVIEW_URL || 'http://127.0.0.1:4173';
const outDir = process.env.SHOT_DIR || path.join('shots', 'viewport');
const viewports = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1440, height: 900 },
];
const routes = ['/', '/settings', '/ai'];

mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
let failed = 0;
for (const viewport of viewports) {
  const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
  for (const route of routes) {
    await page.goto(base + route, { waitUntil: 'networkidle' });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    if (overflow > 1) {
      failed += 1;
      console.error(`横向溢出 ${overflow}px: ${viewport.name} ${route}`);
    }
    const file = path.join(outDir, `${viewport.name}-${route === '/' ? 'home' : route.slice(1)}.png`);
    await page.screenshot({ path: file, fullPage: true });
  }
  await page.close();
}
await browser.close();
console.log(failed ? `完成，但有 ${failed} 处横向溢出` : '完成，所有视口无横向溢出');
process.exitCode = failed ? 1 : 0;
