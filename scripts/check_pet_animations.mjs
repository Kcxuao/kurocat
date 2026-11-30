import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/dafeiyuMotion.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { DAILY_ANIMATIONS, isDailyAnimation, sampleDaFeiYuMotion } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
const middle = [];
for (const [name, { duration }] of Object.entries(DAILY_ANIMATIONS)) {
  assert.ok(isDailyAnimation(name));
  for (let time = 0; time <= duration + 400; time += 40) {
    const pose = sampleDaFeiYuMotion(name, time);
    for (const value of [pose.x, pose.y, pose.tilt, pose.tailX, pose.tailY, pose.gazeX, ...pose.left, ...pose.right]) assert.ok(Number.isFinite(value), `${name} at ${time}`);
    assert.equal(pose.squash, 0, 'Daily gestures must preserve body proportions');
    for (const value of [...pose.left, ...pose.right]) assert.ok(value >= 0 && value <= 1);
  }
  for (const time of [0, duration, duration + 400]) {
    const pose = sampleDaFeiYuMotion(name, time);
    assert.deepEqual([pose.x, pose.y, pose.tilt, pose.tailX, pose.tailY, pose.gazeX], [0, 0, 0, 0, 0, 0]);
    assert.deepEqual(pose.left, [0.33, 0.76]);
    assert.deepEqual(pose.right, [0.67, 0.76]);
    assert.equal(pose.face, 'idle');
  }
  middle.push(JSON.stringify(sampleDaFeiYuMotion(name, duration / 2)));
}
assert.equal(new Set(middle).size, 4, 'Gestures must have different poses');
for (const name of ['__proto__', 'constructor', 'missing', null, 5]) assert.equal(isDailyAnimation(name), false);
assert.ok(sampleDaFeiYuMotion('look-around', 900).gazeX < 0);
assert.ok(sampleDaFeiYuMotion('look-around', 2300).gazeX > 0);
// Exercise the real controller without loading image assets or a desktop window.
const previousWindow = globalThis.window;
const previousImage = globalThis.Image;
const motionPreference = { matches: false };
globalThis.window = { matchMedia: () => motionPreference };
globalThis.Image = class { set src(value) {} };
try {
  const motionUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
  const rendererSource = readFileSync(new URL('../src/dafeiyuRenderer.ts', import.meta.url), 'utf8')
    .replace(/import (\w+) from '[^']+\.png';/g, "const $1 = '';")
    .replaceAll("'./dafeiyuMotion'", JSON.stringify(motionUrl));
  const rendererJs = ts.transpileModule(rendererSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const { DaFeiYuRenderer } = await import(`data:text/javascript;base64,${Buffer.from(rendererJs).toString('base64')}`);
  const renderer = new DaFeiYuRenderer();
  const layout = { logicalW: 420, kbCenterX: 210, kbCenterY: 350, kbWidth: 310, kbHeight: 70, kbTiltRad: 0, mouseBtnX: 60, mouseBtnY: 340, mouseNX: .5, mouseLeft: false, mouseRight: false, mouseActiveAt: -10000, mouseClickAt: -10000, petEnergy: 0, privacyMode: false, privacyTypingAt: -10000, is108: false };
  const now = performance.now() + 20000;
  renderer.update(.016, now, layout);
  assert.equal(renderer.hasDailyAnimation, true, 'Idle time starts an automatic gesture');
  renderer.setCodexMotion(true, false, false, now);
  renderer.update(.016, now + 20, layout);
  assert.equal(renderer.hasDailyAnimation, false, 'Work preempts automatic gestures');
  assert.equal(renderer.previewDailyAnimation('wave', now + 30, layout), true);
  renderer.update(.016, now + 100, layout);
  assert.equal(renderer.hasDailyAnimation, true, 'Explicit preview works during Codex work');
  renderer.update(.016, now + 600, { ...layout, mouseClickAt: now + 500 });
  assert.equal(renderer.hasDailyAnimation, false, 'New user input cancels the preview');
  assert.equal(renderer.previewDailyAnimation('stretch', now, { ...layout, privacyMode: true }), false);
  renderer.setFeedingPhase('eat', now);
  assert.equal(renderer.previewDailyAnimation('stretch', now, layout), false);
  renderer.setFeedingPhase('stop', now);
  renderer.setCodexMotion(false, false, false, now);
  motionPreference.matches = true;
  renderer.update(.016, now + 60000, layout);
  assert.equal(renderer.hasDailyAnimation, false, 'Reduced motion suppresses automatic gestures');
  assert.equal(renderer.previewDailyAnimation('rub-eyes', now + 60001, layout), true);
  renderer.update(.016, now + 63000, layout);
  assert.equal(renderer.hasDailyAnimation, false, 'Previews finish rather than looping');
} finally {
  globalThis.window = previousWindow;
  globalThis.Image = previousImage;
}
console.log('Four animation timelines, transitions, proportions and priority checks passed');
