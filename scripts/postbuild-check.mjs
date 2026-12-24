// 产物自检：构建完成后验证 dist 完整性，并确认构建时确实带了 Supabase 配置
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const strict = process.argv.includes('--strict');

function readEnvValue(key) {
  for (const file of ['.env.local', '.env', '.env.production']) {
    if (!existsSync(file)) continue;
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const index = trimmed.indexOf('=');
      if (index === -1) continue;
      if (trimmed.slice(0, index).trim() === key) {
        return trimmed.slice(index + 1).trim().replace(/^["']|["']$/g, '');
      }
    }
  }
  return '';
}

const htmlPath = 'dist/index.html';
if (!existsSync(htmlPath)) {
  console.error('✗ 缺少 dist/index.html，构建产物不完整');
  process.exit(1);
}

const html = readFileSync(htmlPath, 'utf8');
const refs = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((item) => item[1]);
const missing = refs.filter((ref) => !existsSync(join('dist', ref.replace(/^\//, ''))));

if (missing.length) {
  console.error('✗ index.html 引用的资源不存在：');
  missing.forEach((item) => console.error('  - ' + item));
  process.exit(1);
}

const assetsDir = 'dist/assets';
const jsFiles = existsSync(assetsDir) ? readdirSync(assetsDir).filter((file) => file.endsWith('.js')) : [];
if (jsFiles.length === 0) {
  console.error('✗ dist/assets 下没有 JS 产物');
  process.exit(1);
}

let total = 0;
let biggest = { name: '', size: 0 };
for (const file of jsFiles) {
  const size = statSync(join(assetsDir, file)).size;
  total += size;
  if (size > biggest.size) biggest = { name: file, size };
}

if (biggest.size > 3 * 1024 * 1024) {
  console.warn('! 单个 JS 产物超过 3MB：' + biggest.name + '（' + (biggest.size / 1024 / 1024).toFixed(1) + 'MB），检查是否误打包了大文件');
}

const supabaseUrl = readEnvValue('VITE_SUPABASE_URL');
const configured = Boolean(supabaseUrl) && !supabaseUrl.includes('placeholder') && supabaseUrl.includes('.supabase.co');

if (!configured) {
  const message = '构建时没有有效的 VITE_SUPABASE_URL（当前值："' + (supabaseUrl || '空') + '"），产物装起来会提示"未配置数据库"';
  if (strict) {
    console.error('✗ ' + message);
    console.error('  修复：复制 .env.example 为 .env.local，填写 VITE_SUPABASE_URL 与 VITE_SUPABASE_ANON_KEY，然后重新构建');
    process.exit(1);
  }
  console.warn('! ' + message);
}

console.log('✓ 产物自检通过：' + jsFiles.length + ' 个 JS，合计 ' + (total / 1024 / 1024).toFixed(2) + ' MB，最大 ' + biggest.name);
