import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import './codexWork.css';

type Phase = 'disabled' | 'waiting' | 'idle' | 'working' | 'approval' | 'done' | 'interrupted';
export interface HandoffNotice { session: string; kind: 'approval' | 'done' | 'working'; at: number }
export interface CodexStatus {
  phase: Phase; active: number; pending: number; unread: number; notices: HandoffNotice[]; quiet: boolean;
}
export interface CodexConfig { status: CodexStatus; hooks: string | null; openHandoff: boolean }

export function codexLabel({ phase, active }: CodexStatus) {
  if (phase === 'approval') return 'Codex 等你确认';
  if (phase === 'working' && active > 1) return `Codex 工作中 · ${active} 条`;
  return { disabled: '工作模式已关闭', waiting: '等待 Codex', idle: 'Codex 待命',
    working: 'Codex 工作中', done: 'Codex 回完啦', interrupted: 'Codex 已中断' }[phase];
}

export async function attachCodexWork(engine: { setCodexMotion(working: boolean, done: boolean, approval: boolean): void }) {
  const badge = document.createElement('button');
  badge.type = 'button';
  badge.id = 'codex-work-badge';
  badge.hidden = true;
  badge.setAttribute('aria-live', 'polite');
  badge.onclick = () => { void invoke('open_codex_handoff').catch(console.error); };
  document.body.append(badge);
  const render = (status: CodexStatus) => {
    badge.hidden = status.phase === 'disabled';
    badge.dataset.phase = status.phase;
    document.body.classList.toggle('codex-work-visible', !badge.hidden);
    const actionable = status.pending > 0 || status.unread > 0;
    badge.disabled = !actionable;
    badge.classList.toggle('quiet', status.quiet);
    badge.textContent = status.pending
      ? status.pending + ' 项待确认' + (status.active ? ' · ' + status.active + ' 条工作中' : '')
      : status.phase === 'done' ? codexLabel(status)
      : status.unread ? status.unread + ' 条未读回复' + (status.active ? ' · ' + status.active + ' 条工作中' : '')
      : codexLabel(status);
    badge.title = actionable ? '打开工作交接' : '';
    engine.setCodexMotion(status.phase === 'working', status.phase === 'done' && !status.quiet,
      status.phase === 'approval' && !status.quiet);
  };
  let received = false;
  await listen<CodexStatus>('kuro-codex-work', ({ payload }) => { received = true; render(payload); });
  const data = await invoke<CodexConfig>('get_work_mode');
  if (!received) render(data.status);
}
