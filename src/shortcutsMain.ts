import './shortcuts.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { fillIcon, loadShortcuts, type ShortcutView } from './shortcutShared';
import { ShortcutEffects, type EffectLayout, type EffectPoint } from './shortcutEffects';

let view: ShortcutView = { items: [], icons: {}, error: null, effect: 'energy', scenes: [], activeScene: '', editingScene: '' };
type SceneRect = { x: number; y: number; w: number; h: number };
type MenuLayout = EffectLayout & { scene: [SceneRect, SceneRect] | null; rotates: boolean; first: number; page: number; pages: number; pager: EffectPoint | null };
let layout: MenuLayout | null = null;
let busy = false, wantedOpen = false, loaded = false;
let revealFrame = 0;
let revealDelay = 0;
let layoutSignature = '';
const root = document.getElementById('shortcuts')!;
root.classList.add('shortcut-stage');
const effects = new ShortcutEffects(root, () => {
  if (wantedOpen && layout?.rotates) void invoke('shortcut_orbit_ready').catch(console.error);
});
const buttons = document.createElement('div'); buttons.className = 'shortcut-buttons'; root.append(buttons);
const pager = document.createElement('button'); pager.type = 'button'; pager.className = 'shortcut-pager';
pager.hidden = true;
pager.onclick = () => { if (wantedOpen && !busy) void invoke('shortcut_next_page').catch(console.error); };
root.append(pager);
const sceneControl = document.createElement('div'); sceneControl.className = 'radial-scenes';
sceneControl.hidden = true; root.append(sceneControl);
let pickerOpen = false;
let showScene = false;

function renderScenes(): void {
  const area = layout?.scene?.[pickerOpen ? 1 : 0];
  sceneControl.hidden = !wantedOpen || !showScene || !area || view.scenes.length < 2;
  sceneControl.replaceChildren();
  if (sceneControl.hidden || !layout || !area) return;
  const { x, y, sf } = layout;
  sceneControl.style.left = ((area.x - x) / sf) + 'px';
  sceneControl.style.top = ((area.y - y) / sf) + 'px';
  sceneControl.style.width = (area.w / sf) + 'px';
  sceneControl.style.height = (area.h / sf) + 'px';
  const active = view.scenes.find(scene => scene.id === view.activeScene);
  if (!pickerOpen) {
    const toggle = document.createElement('button'); toggle.type = 'button';
    toggle.textContent = (active?.name ?? '日常') + ' ▾';
    toggle.setAttribute('aria-label', '切换快捷环场景');
    toggle.onclick = async () => {
      if (!wantedOpen || busy) return;
      await invoke('shortcut_scene_picker', { open: true });
      if (wantedOpen) { pickerOpen = true; renderScenes(); }
    };
    sceneControl.append(toggle);
    return;
  }
  for (const scene of view.scenes) {
    const option = document.createElement('button'); option.type = 'button';
    option.textContent = scene.name + (scene.id === view.activeScene ? ' ✓' : '');
    option.title = scene.name;
    option.onclick = async () => {
      if (busy || !wantedOpen) return;
      busy = true;
      try {
        await invoke('edit_shortcut_scene', { action: 'activate', sceneId: scene.id });
        await invoke('shortcut_scene_picker', { open: false });
        pickerOpen = false;
        await refresh();
      } catch (error) { console.error('Scene switch failed:', error); }
      finally { busy = false; renderScenes(); }
    };
    sceneControl.append(option);
  }
}

function reveal(): void {
  cancelAnimationFrame(revealFrame); clearTimeout(revealDelay);
  if (!wantedOpen || !loaded || !layout) return;
  // Explicit Web Animations also work when data arrives after visibility events.
  revealFrame = requestAnimationFrame(() => {
    revealFrame = requestAnimationFrame(() => {
      // Let the native transparent window reach the compositor before starting.
      revealDelay = window.setTimeout(() => { if (wantedOpen) effects.show(); }, 140);
    });
  });
}
function render(): void {
  effects.dispose(); buttons.replaceChildren(); renderScenes(); if (!layout) return;
  const elements = view.items.flatMap((item, index) => {
    const local = index - layout!.first;
    const point = layout!.buttons[local]; if (!point) return [];
    const button = document.createElement('button'); button.type = 'button'; button.className = 'radial-shortcut';
    button.setAttribute('aria-label', item.name); button.title = item.name;
    button.style.left = `${(point.x - layout!.x) / layout!.sf - 24}px`;
    button.style.top = `${(point.y - layout!.y) / layout!.sf - 24}px`;
    fillIcon(button, item, view.icons);
    button.addEventListener('click', async () => {
      if (busy || !wantedOpen) return; busy = true; root.classList.add('launching');
      try {
        await effects.click(local);
        if (wantedOpen && button.isConnected) await invoke('launch_shortcut', { id: item.id });
      } catch (error) { console.error('Shortcut launch failed:', error); }
      finally { busy = false; root.classList.remove('launching'); }
    }); buttons.append(button); return [button];
  });
  effects.configure(layout, elements, view.effect);
  pager.hidden = !layout.pager || !wantedOpen;
  if (layout.pager) {
    pager.style.left = `${(layout.pager.x - layout.x) / layout.sf - 24}px`;
    pager.style.top = `${(layout.pager.y - layout.y) / layout.sf - 24}px`;
    pager.textContent = `${layout.page + 1}/${layout.pages} ›`;
    pager.setAttribute('aria-label', `下一页，当前第 ${layout.page + 1} 页，共 ${layout.pages} 页`);
  }
  reveal();
}
async function refresh(): Promise<void> { view = await loadShortcuts(); loaded = true; render(); }
async function start(): Promise<void> {
  await listen<MenuLayout>('kuro-shortcuts-layout', event => {
    const l = event.payload;
    // Native and JS emitters can serialize object keys in different orders.
    const signature = JSON.stringify([l.x, l.y, l.w, l.h, l.sf, l.anchor.x, l.anchor.y, l.first, l.page, l.pages, l.rotates, l.pager?.x, l.pager?.y, l.scene, ...l.buttons.flatMap(p => [p.x, p.y])]);
    if (signature === layoutSignature) return;
    layoutSignature = signature; layout = event.payload; render();
  });
  await listen<boolean>('kuro-shortcut-scene-visibility', ({ payload }) => {
    showScene = payload;
    if (!showScene) pickerOpen = false;
    renderScenes();
  });
  await listen<boolean>('kuro-shortcuts-visibility', event => {
    const opening = event.payload && !wantedOpen;
    wantedOpen = event.payload;
    if (!wantedOpen) { pickerOpen = false; showScene = false; }
    renderScenes();
    pager.hidden = !wantedOpen || !layout?.pager;
    if (wantedOpen) {
      if (opening && layout) effects.moveButtons(layout.buttons, layout);
      reveal();
    } else {
      cancelAnimationFrame(revealFrame); clearTimeout(revealDelay); effects.hide();
    }
  });
  await listen<EffectPoint[]>('kuro-shortcuts-orbit', ({ payload }) => {
    if (wantedOpen && layout?.rotates) effects.moveButtons(payload, layout);
  });
  await listen('kuro-shortcuts-changed', () => { if (!busy) void refresh().catch(console.error); });
  await refresh(); await invoke('shortcut_layout');
}
document.addEventListener('contextmenu', event => event.preventDefault());
void start().catch(console.error);
