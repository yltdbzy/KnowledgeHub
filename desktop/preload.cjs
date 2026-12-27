// 桌面壳的预加载脚本：把本地 config.json 注入页面，并提供保存能力。
// 渲染进程关闭了沙箱但保留上下文隔离，页面只能通过下面这两个只读接口访问 Node 能力。
const { contextBridge, ipcRenderer } = require('electron');
const fs = require('node:fs');

function argValue(flag) {
  const prefix = flag + '=';
  const hit = process.argv.find((item) => item.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

const configPath = argValue('--kh-config-path');

function readConfig() {
  try {
    if (!configPath || !fs.existsSync(configPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (error) {
    console.warn('读取本地 AI 配置失败：', error);
    return null;
  }
}

contextBridge.exposeInMainWorld('__KH_CONFIG__', readConfig());
contextBridge.exposeInMainWorld('khDesktop', {
  isDesktop: true,
  configPath,
  saveConfig: (config) => ipcRenderer.invoke('kh:save-config', config),
  // AI 请求交给主进程发（Node 侧无跨域限制），解决页面直连大模型接口被 CORS 拦截
  aiRequest: (payload) => ipcRenderer.invoke('kh:ai-request', payload),
});
