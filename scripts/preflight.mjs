// 打包预检：在耗时构建前先把环境问题挡下来
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const problems = [];
const hints = [];

function check(label, ok, hint) {
  if (ok) {
    console.log('  ok  ' + label);
    return;
  }
  problems.push(label);
  if (hint) hints.push(hint);
}

console.log('打包预检：');

check('根依赖 node_modules', existsSync('node_modules'), '先执行：npm ci');
check('桌面端依赖 desktop/node_modules', existsSync(join('desktop', 'node_modules')), '先执行：npm --prefix desktop install');
check(
  '配置文件 .env.local 或 .env',
  existsSync('.env.local') || existsSync('.env'),
  '复制 .env.example 为 .env.local，填写 VITE_SUPABASE_URL 与 VITE_SUPABASE_ANON_KEY（否则装出来的应用会提示未配置数据库）',
);

const cacheDirs = [];
if (process.env.ELECTRON_CACHE) cacheDirs.push(process.env.ELECTRON_CACHE);
if (process.env.LOCALAPPDATA) cacheDirs.push(join(process.env.LOCALAPPDATA, 'electron', 'Cache'));
if (process.env.HOME) cacheDirs.push(join(process.env.HOME, '.cache', 'electron'));
const cached = cacheDirs.some((dir) => existsSync(dir));
const extracted = existsSync(join('desktop', 'node_modules', 'electron', 'dist', 'electron.exe'));

if (cached || extracted) {
  console.log('  ok  Electron 运行时' + (cached ? '（命中缓存）' : '（已解压到 node_modules）'));
} else {
  console.log('  !   Electron 运行时（无缓存，首次将从 GitHub 下载约 100MB）');
  console.log('      国内网络建议先执行：');
  console.log('      $env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"');
  console.log('      $env:ELECTRON_CACHE="D:\\Project\\_cache\\electron"');
}

if (problems.length) {
  console.error('\n预检未通过，先处理以下问题：');
  problems.forEach((item) => console.error('  - ' + item));
  hints.forEach((item) => console.error('    ' + item));
  process.exit(1);
}

console.log('预检通过，开始构建。\n');
