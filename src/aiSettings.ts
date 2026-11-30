import { invoke } from '@tauri-apps/api/core';

export interface AiState {
  settings: { endpoint: string; model: string; proactive: boolean; frequency: string };
  history: { role: string; content: string }[];
  choices: string[];
  hasKey: boolean;
  muted: boolean;
  error?: string;
}

export function setupAiSettings() {
  const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const form = byId<HTMLFormElement>('settings');
  const endpoint = byId<HTMLInputElement>('endpoint');
  const model = byId<HTMLInputElement>('model');
  const key = byId<HTMLInputElement>('key');
  const forget = byId<HTMLInputElement>('forget-key');
  const proactive = byId<HTMLInputElement>('proactive');
  const frequency = byId<HTMLSelectElement>('frequency');
  const status = byId('ai-settings-status');
  let muted = false;
  let busy = false;

  async function refresh(): Promise<AiState> {
    const state = await invoke<AiState>('get_ai_chat');
    endpoint.value = state.settings.endpoint;
    model.value = state.settings.model;
    proactive.checked = state.settings.proactive;
    frequency.value = state.settings.frequency;
    key.placeholder = state.hasKey ? '已保存，留空保留原密钥' : '不需要密钥时留空';
    byId('forget-row').hidden = !state.hasKey;
    key.value = '';
    forget.checked = false;
    muted = state.muted;
    byId('mute').textContent = muted ? '恢复搭话' : '今天别搭话';
    if (state.error) status.textContent = state.error;
    return state;
  }
  async function run(pending: string, action: () => Promise<string>) {
    if (busy) return;
    busy = true;
    status.textContent = pending;
    const controls = form.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('input, button, select');
    controls.forEach(control => { control.disabled = true; });
    try { status.textContent = await action(); }
    catch (error) { status.textContent = String(error); }
    finally { busy = false; controls.forEach(control => { control.disabled = false; }); }
  }
  form.onsubmit = event => {
    event.preventDefault();
    void run('正在保存…', async () => {
      await invoke('save_ai_settings', {
        settings: { endpoint: endpoint.value, model: model.value, proactive: proactive.checked, frequency: frequency.value },
        apiKey: forget.checked ? '' : key.value.trim() || null,
      });
      await refresh();
      return '设置已保存。';
    });
  };
  byId('test').onclick = () => { void run('正在测试已保存的模型…', async () => {
    await invoke('send_ai_message', { text: '', test: true });
    return '连接成功。';
  }); };
  byId('try-opener').onclick = () => { void run('桌宠正在想开场白…', async () => {
    await invoke('preview_ai_opener'); return '已发送搭话。';
  }); };
  byId('mute').onclick = () => { void run('正在保存…', async () => {
    await invoke('mute_ai_today', { mute: !muted }); await refresh();
    return muted ? '桌宠今天会保持安静。' : '已恢复主动搭话。';
  }); };
  return { refresh };
}
