import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import './aiChat.css';

import { setupAiSettings, type AiState as ChatState } from './aiSettings';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const history = byId('history');
const replies = byId('replies');
const input = byId<HTMLInputElement>('message');
const config = setupAiSettings();
const status = byId('status');
let busy = false;

function showConfig(open: boolean) {
  byId('chat').hidden = open;
  byId('config').hidden = !open;
  byId('show-chat').setAttribute('aria-pressed', String(!open));
  byId('show-config').setAttribute('aria-pressed', String(open));
}

async function refresh(fillSettings = false) {
  const state = fillSettings ? await config.refresh() : await invoke<ChatState>('get_ai_chat');
  history.replaceChildren();
  if (!state.history.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = state.settings.endpoint ? '和桌宠打个招呼吧。' : '先在「模型与搭话」里配置模型。';
    history.append(empty);
  }
  for (const message of state.history) {
    const line = document.createElement('p');
    line.className = message.role === 'user' ? 'user' : 'pet';
    line.textContent = message.content;
    history.append(line);
  }
  history.scrollTop = history.scrollHeight;
  replies.replaceChildren();
  for (const choice of state.choices) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = choice;
    button.onclick = () => void send(choice);
    replies.append(button);
  }
  if (state.error) status.textContent = state.error;
  return state;
}

async function run(pending: string, action: () => Promise<string>) {
  if (busy) return;
  busy = true;
  status.textContent = pending;
  const controls = () => document.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('form input, form button, form select, #replies button');
  for (const element of controls()) element.disabled = true;
  try { status.textContent = await action(); }
  catch (error) { status.textContent = String(error); }
  finally {
    busy = false;
    for (const element of controls()) element.disabled = false;
  }
}

function send(text: string) {
  if (!text.trim()) return;
  return run('桌宠正在想怎么回你…', async () => {
    await invoke('send_ai_message', { text, test: false });
    input.value = '';
    await refresh();
    return '';
  });
}

byId('show-chat').onclick = () => showConfig(false);
byId('show-config').onclick = () => showConfig(true);
byId<HTMLFormElement>('send').onsubmit = event => { event.preventDefault(); void send(input.value); };
void (async () => {
  await listen('kuro-ai-open', () => { if (!busy) void refresh().catch(error => { status.textContent = String(error); }); });
  const state = await refresh(true);
  showConfig(!state.settings.endpoint);
})().catch(error => { status.textContent = String(error); });
