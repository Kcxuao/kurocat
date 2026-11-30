import './configBackup.css';
import { invoke } from '@tauri-apps/api/core';

interface WebDav { url: string; username: string }
interface Preview { exportedAt: number; appVersion: string; sections: string[] }
const panel = document.querySelector<HTMLElement>('#config-backup')!;
const form = document.querySelector<HTMLFormElement>('#webdav-form')!;
const url = document.querySelector<HTMLInputElement>('#webdav-url')!;
const username = document.querySelector<HTMLInputElement>('#webdav-username')!;
const password = document.querySelector<HTMLInputElement>('#webdav-password')!;
const clearPassword = document.querySelector<HTMLInputElement>('#webdav-clear-password')!;
const status = document.querySelector<HTMLElement>('#config-backup-status')!;
const preview = document.querySelector<HTMLDialogElement>('#config-preview')!;
const previewText = document.querySelector<HTMLElement>('#config-preview-text')!;
const connectionState = document.querySelector<HTMLElement>('#webdav-connection-state')!;
const uploadConfirm = document.querySelector<HTMLDialogElement>('#webdav-upload-confirm')!;
let saved: WebDav = { url: '', username: '' };
let hasPassword = false;
let busy = false;

function connection(): WebDav { return { url: url.value.trim(), username: username.value }; }
function requireSaved() {
  const current = connection();
  if (current.url !== saved.url || current.username !== saved.username || password.value || clearPassword.checked) {
    throw new Error('连接信息已更改，请先保存连接。');
  }
  if (!current.url) throw new Error('请先填写并保存 WebDAV 连接。');
}
async function run(action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  status.textContent = '正在处理…';
  const controls = panel.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input');
  controls.forEach(control => { control.disabled = true; });
  try { await action(); }
  catch (error) { status.textContent = String(error); }
  finally { busy = false; controls.forEach(control => { control.disabled = false; }); }
}
function showPreview(data: Preview) {
  const time = new Date(data.exportedAt * 1000).toLocaleString('zh-CN');
  previewText.textContent = `备份时间：${time} · v${data.appVersion}。将恢复：${data.sections.join('、')}。`;
  if (!preview.open) preview.showModal();
  uploadConfirm.close();
  status.textContent = '备份校验通过，请确认恢复。';
}
async function refreshConnection() {
  const data = await invoke<{ settings: WebDav; hasPassword: boolean }>('get_webdav');
  saved = data.settings;
  hasPassword = data.hasPassword;
  url.value = saved.url;
  username.value = saved.username;
  password.value = '';
  clearPassword.checked = false;
  password.placeholder = hasPassword ? '已保存密码，留空保持不变' : '输入密码 / 应用密码';
  connectionState.textContent = saved.url ? `尚未检测 · ${new URL(saved.url).hostname}` : '尚未配置连接';
  connectionState.dataset.state = 'unknown';
  document.querySelector<HTMLDetailsElement>('#webdav-connection')!.open = !saved.url;
}
for (const field of [url, username, password, clearPassword]) {
  field.addEventListener('input', () => {
    const current = connection();
    connectionState.textContent = '连接信息已更改，请保存并测试。';
    connectionState.dataset.state = 'unknown';
    password.placeholder = hasPassword && current.url === saved.url && current.username === saved.username
      ? '已保存密码，留空保持不变' : '新地址或账号请填写密码';
    uploadConfirm.close();
  });
}
document.querySelector<HTMLButtonElement>('#config-export')!.onclick = () => { void run(async () => {
  const path = await invoke<string | null>('export_config');
  status.textContent = path ? `已导出：${path}` : '已取消导出。';
}); };
document.querySelector<HTMLButtonElement>('#config-import')!.onclick = () => { void run(async () => {
  preview.close();
  const data = await invoke<Preview | null>('preview_config_file');
  if (data) showPreview(data); else status.textContent = '已取消导入。';
}); };
document.querySelector<HTMLButtonElement>('#config-cancel')!.onclick = () => {
  preview.close();
  status.textContent = '已取消恢复。';
};
document.querySelector<HTMLButtonElement>('#config-restore')!.onclick = () => { void run(async () => {
  await invoke('restore_config');
  status.textContent = '正在重启并恢复配置…';
}); };
form.onsubmit = event => {
  event.preventDefault();
  const settings = connection();
  const secret = clearPassword.checked ? '' : password.value || null;
  void run(async () => {
    await invoke('save_webdav', { settings, password: secret });
    await refreshConnection();
    uploadConfirm.close();
    await testConnection();
  });
};
async function testConnection() {
  connectionState.dataset.state = 'checking';
  connectionState.textContent = '正在检查认证、目录和临时文件读写…';
  try {
    const result = await invoke<{ message: string; url: string }>('test_webdav');
    connectionState.dataset.state = 'ok';
    connectionState.textContent = `连接正常 · ${new Date().toLocaleTimeString('zh-CN')}`;
    status.textContent = `${result.message} 同步位置：${result.url}`;
  } catch (error) {
    connectionState.dataset.state = 'error';
    connectionState.textContent = '连接测试失败';
    status.textContent = String(error);
  }
}
document.querySelector<HTMLButtonElement>('#webdav-test')!.onclick = () => { void run(async () => {
  requireSaved(); await testConnection();
}); };
document.querySelector<HTMLButtonElement>('#webdav-upload')!.onclick = () => {
  try { requireSaved(); if (!uploadConfirm.open) uploadConfirm.showModal(); preview.close(); status.textContent = ''; }
  catch (error) { status.textContent = String(error); }
};
document.querySelector<HTMLButtonElement>('#webdav-upload-cancel')!.onclick = () => {
  uploadConfirm.close();
  status.textContent = '已取消上传。';
};
document.querySelector<HTMLButtonElement>('#webdav-upload-confirmed')!.onclick = () => { void run(async () => {
  requireSaved();
  await invoke('webdav_upload');
  uploadConfirm.close();
  status.textContent = `已上传到 ${saved.url}`;
}); };
document.querySelector<HTMLButtonElement>('#webdav-download')!.onclick = () => { void run(async () => {
  preview.close();
  requireSaved();
  showPreview(await invoke<Preview>('webdav_download'));
}); };
if (navigator.userAgent.includes('Windows')) {
  panel.hidden = false;
  document.querySelector<HTMLButtonElement>('#backup-tab')!.hidden = false;
  void run(async () => { await refreshConnection(); status.textContent = ''; });
}
