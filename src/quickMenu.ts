import './quickMenu.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

interface QuickState { quiet: boolean; scenes: [string, string, boolean][] }
const status = document.querySelector<HTMLElement>('#quick-status')!;
let busy = false;
async function action(name: string, sceneId: string | null = null) {
  if (busy) return;
  busy = true;
  status.textContent = '';
  document.querySelectorAll<HTMLButtonElement>('button').forEach(button => { button.disabled = true; });
  try { await invoke('quick_menu_action', { action: name, sceneId }); }
  catch (error) { status.textContent = String(error); }
  finally {
    busy = false;
    document.querySelectorAll<HTMLButtonElement>('button').forEach(button => { button.disabled = false; });
  }
}
async function refresh() {
  const state = await invoke<QuickState>('get_quick_menu');
  status.textContent = '';
  document.querySelector<HTMLDetailsElement>('.scene-chooser')!.open = false;
  const active = state.scenes.find(scene => scene[2]);
  document.querySelector('#active-scene')!.textContent = active?.[1] ?? '选择场景';
  const quiet = document.querySelector('#quiet-text')!;
  quiet.replaceChildren(document.createTextNode(state.quiet ? '恢复互动' : '暂时安静'));
  const detail = document.createElement('small');
  detail.textContent = state.quiet ? '结束安静时间' : '一小时内不主动打扰';
  quiet.append(detail);
  document.querySelector('#quick-scenes')!.replaceChildren(...state.scenes.map(([id, name, active]) => {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = name;
    button.setAttribute('aria-pressed', String(active));
    if (active) { const mark = document.createElement('span'); mark.textContent = '✓'; button.append(mark); }
    button.onclick = () => { void action('scene', id); };
    return button;
  }));
}
document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => {
  button.onclick = () => { void action(button.dataset.action!); };
});
const close = () => { void invoke('close_quick_menu'); };
document.body.addEventListener('pointerdown', event => { if (event.target === document.body) close(); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') { close(); return; }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const items = [...document.querySelectorAll<HTMLElement>('button, summary')].filter(item => item.getClientRects().length && !item.hasAttribute('disabled'));
  if (!items.length) return;
  event.preventDefault();
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
  items[next].focus();
});
void (async () => {
  await listen('kuro-quick-open', () => { void refresh().catch(error => { status.textContent = String(error); }); });
  await refresh();
})().catch(error => { status.textContent = String(error); });
