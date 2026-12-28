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
ipcMain.handle('kh:ai-request', async (_event, payload) => {
  const url = String(payload?.url || '');
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, error: '接口地址需要以 http:// 或 https:// 开头' };
  }
  const timeoutMs = Number(payload?.timeoutMs) > 0 ? Number(payload.timeoutMs) : 60000;
  try {
    const response = await fetch(url, {
      method: payload.method || 'POST',
      headers: payload.headers && typeof payload.headers === 'object' ? payload.headers : {},
      body: typeof payload.body === 'string' && payload.body ? payload.body : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await response.text();
    return { ok: true, status: response.status, body };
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
