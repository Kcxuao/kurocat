import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { codexLabel, type CodexConfig, type CodexStatus } from './codexWorkView';

const panel = document.querySelector<HTMLElement>('#codex-work-settings')!;
const toggle = document.querySelector<HTMLButtonElement>('#codex-work-toggle')!;
const check = document.querySelector('#codex-work-check')!;
const help = document.querySelector<HTMLDetailsElement>('#codex-work-help')!;
const statusText = document.querySelector('#codex-work-state')!;
const hooks = document.querySelector<HTMLTextAreaElement>('#codex-work-hooks')!;
const copy = document.querySelector<HTMLButtonElement>('#codex-work-copy')!;
const error = document.querySelector('#codex-work-error')!;
const handoff = document.querySelector<HTMLDetailsElement>('#codex-handoff')!;
const handoffTitle = document.querySelector('#codex-handoff-title')!;
const handoffList = document.querySelector('#codex-handoff-list')!;
const handoffOpen = document.querySelector<HTMLButtonElement>('#codex-handoff-open')!;
const handoffClear = document.querySelector<HTMLButtonElement>('#codex-handoff-clear')!;
const handoffError = document.querySelector('#codex-handoff-error')!;
let enabled = false;

function render(status: CodexStatus) {
  enabled = status.phase !== 'disabled';
  panel.hidden = false;
  document.querySelector<HTMLButtonElement>('#work-tab')!.hidden = false;
  help.hidden = !enabled;
  toggle.setAttribute('aria-checked', String(enabled));
  check.textContent = enabled ? '✓' : '';
  statusText.textContent = codexLabel(status);
  handoff.hidden = !enabled;
  handoffClear.disabled = !status.unread;
  handoffTitle.textContent = status.pending || status.unread
    ? '工作交接 · ' + status.pending + ' 待确认 / ' + status.unread + ' 未读'
    : '工作交接';
  const labels = { approval: '待确认', done: '回复结束', working: '工作中' };
  handoffList.replaceChildren(...status.notices.map(notice => {
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = labels[notice.kind] + ' · ' + notice.session.slice(-8);
    name.title = '会话 ' + notice.session;
    const time = document.createElement('time');
    time.textContent = new Date(notice.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    item.append(name, time);
    return item;
  }));
  if (!status.notices.length) {
    const empty = document.createElement('li');
    empty.textContent = '暂无交接事项';
    handoffList.append(empty);
  }
}

async function refresh() {
  const data = await invoke<CodexConfig>('get_work_mode');
  hooks.value = data.hooks ?? '';
  render(data.status);
  if (data.openHandoff) showHandoff();
}

function showHandoff() {
  document.querySelector<HTMLButtonElement>('[data-tab="work"]')?.click();
  handoff.open = true;
  handoff.scrollIntoView({ block: 'nearest' });
}

async function runHandoff(command: string) {
  handoffError.textContent = '';
  try {
    await invoke(command);
    await refresh();
  } catch (reason) { handoffError.textContent = String(reason); }
}
handoffOpen.onclick = () => { void runHandoff('open_codex_desktop'); };
handoffClear.onclick = () => { void runHandoff('clear_codex_handoff'); };

toggle.onclick = async () => {
  toggle.disabled = true;
  error.textContent = '';
  try {
    const next = !enabled;
    await invoke('set_work_mode', { enabled: next });
    await refresh();
    help.open = next;
  } catch (reason) { error.textContent = String(reason); }
  finally { toggle.disabled = false; }
};
copy.onclick = async () => {
  try { await navigator.clipboard.writeText(hooks.value); error.textContent = '已复制。'; }
  catch { hooks.focus(); hooks.select(); error.textContent = '请按 Ctrl+C 复制。'; }
};

if (navigator.userAgent.includes('Windows')) {
  void (async () => {
    await listen<CodexStatus>('kuro-codex-work', ({ payload }) => render(payload));
    await listen('kuro-open-codex-handoff', showHandoff);
    await listen('kuro-menu-opened', () => { void refresh().catch(() => {}); });
    await refresh();
  })().catch(() => {});
}
