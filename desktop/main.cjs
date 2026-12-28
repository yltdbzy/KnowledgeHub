// KnowledgeHub 桌面客户端主进程
// 作用：起一个只监听 127.0.0.1 的静态服务器托管 dist，再把窗口指向它。
// 这样做的好处是 React Router 的 BrowserRouter 无需改成 HashRouter，刷新与深链接都正常。
const { app, BrowserWindow, Menu, shell, ipcMain } = require('electron');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');

const DIST = app.isPackaged
  ? path.join(process.resourcesPath, 'dist')
  : path.join(__dirname, '..', 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
};

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const pathname = decodeURIComponent((req.url || '/').split('?')[0]);
      const candidate = path.join(DIST, pathname === '/' ? 'index.html' : pathname);

      const relativeToDist = path.relative(DIST, candidate);
      if (relativeToDist.startsWith('..') || path.isAbsolute(relativeToDist)) {
        res.statusCode = 403;
        res.end('Forbidden');
        return;
      }

      fs.stat(candidate, (err, stat) => {
        // 未知路径回落 index.html，交给前端路由处理
        const target = err || stat.isDirectory() ? path.join(DIST, 'index.html') : candidate;
        fs.readFile(target, (readErr, buffer) => {
          if (readErr) {
            res.statusCode = 404;
            res.end('Not found');
            return;
          }
          res.setHeader('Content-Type', MIME[path.extname(target).toLowerCase()] || 'application/octet-stream');
          res.end(buffer);
        });
      });
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

let mainWindow = null;

// 本地 AI 配置文件：%APPDATA%/KnowledgeHub/config.json（或对应平台的 userData 目录）
function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

/** 读取已保存的本地 AI 配置，用于判定哪些域名属于「用户自己配置的服务」 */
function readLocalConfig() {
  try {
    const file = configPath();
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** 用户自己配置过的接口域名（含本机 Ollama），只有这些允许走内网地址 */
function configuredAiHosts() {
  const hosts = new Set();
  const ai = readLocalConfig()?.ai;
  for (const key of ['baseUrl', 'proxyUrl']) {
    const raw = ai?.[key];
    if (typeof raw !== 'string' || !raw) continue;
    try {
      hosts.add(new URL(raw).hostname.toLowerCase());
    } catch {
      /* 忽略非法配置 */
    }
  }
  return hosts;
}

/** 内网 / 回环 / 链路本地 / 云元数据地址：只有用户显式配置过的域名才放行 */
function isPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '::1' || host === '0.0.0.0') return true;
  if (/^(fc|fd|fe80)/.test(host)) return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!v4) return false;
  const [a, b] = [Number(v4[1]), Number(v4[2])];
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

ipcMain.handle('kh:save-config', (_event, config) => {
  try {
    const file = configPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(config, null, 2), 'utf8');
    return { ok: true, path: file };
  } catch (error) {
    console.error('写入本地配置失败：', error);
    return { ok: false };
  }
});

// 渲染进程运行在本机静态服务器（http://127.0.0.1:<port>）上，直接请求外部大模型接口会被
// 浏览器的跨域（CORS）策略拦截（智谱等接口不返回 Access-Control-Allow-Origin，报 Failed to fetch）。
// 因此 AI 请求统一经下面的 IPC 交给主进程转发：Node 侧没有跨域限制。
ipcMain.handle('kh:ai-request', async (event, payload) => {
  // 只接受本窗口发来的请求，其他 webContents（含将来新增的页面）拿不到这个通道
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    return { ok: false, error: 'forbidden' };
  }

  let parsed;
  try {
    parsed = new URL(String(payload?.url || ''));
  } catch {
    return { ok: false, error: '接口地址不合法' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: '接口地址需要以 http:// 或 https:// 开头' };
  }

  const host = parsed.hostname.toLowerCase();
  const allowedHosts = configuredAiHosts();
  if (isPrivateHost(host) && !allowedHosts.has(host.replace(/^\[|\]$/g, ''))) {
    return { ok: false, error: '不允许访问内网地址：' + host };
  }

  const method = String(payload?.method || 'POST').toUpperCase();
  if (method !== 'POST' && method !== 'GET') {
    return { ok: false, error: '不支持的请求方法' };
  }
  const body = typeof payload?.body === 'string' ? payload.body : '';
  if (body.length > 512 * 1024) {
    return { ok: false, error: '请求内容过大' };
  }

  const requestedTimeout = Number(payload?.timeoutMs);
  const timeoutMs = Math.min(Math.max(Number.isFinite(requestedTimeout) && requestedTimeout > 0 ? requestedTimeout : 60000, 1000), 120000);
  try {
    const response = await fetch(parsed, {
      method,
      headers: payload.headers && typeof payload.headers === 'object' ? payload.headers : {},
      body: method === 'GET' ? undefined : body || undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    if (text.length > 1024 * 1024) {
      return { ok: false, error: '模型返回内容过大' };
    }
    return { ok: true, status: response.status, body: text };
  } catch (error) {
    if (error && error.name === 'TimeoutError') {
      return { ok: false, error: `请求超时（${Math.round(timeoutMs / 1000)} 秒）` };
    }
    const cause = error && error.cause && (error.cause.code || error.cause.message);
    const message = error && error.message ? error.message : String(error);
    return { ok: false, error: cause ? `${message}（${cause}）` : message };
  }
});

async function createWindow() {
  const port = await startServer();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'KnowledgeHub',
    backgroundColor: '#f4f1ea',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // preload 需要读取本地 config.json，因此关闭渲染进程沙箱；上下文隔离仍然开启
      sandbox: false,
      additionalArguments: ['--kh-config-path=' + configPath()],
    },
  });

  mainWindow.loadURL('http://127.0.0.1:' + port + '/');

  // 站外链接一律交给系统浏览器，不在应用内开新窗口
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});
