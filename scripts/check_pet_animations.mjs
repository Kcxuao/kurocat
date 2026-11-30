import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/dafeiyuMotion.ts', import.meta.url), 'utf8');
const texture = readFileSync(new URL('../src/assets/dafeiyu/dafeiyu-hd-base.png', import.meta.url));
assert.equal(texture.subarray(1, 4).toString(), 'PNG');
assert.ok(texture.readUInt32BE(16) >= 896 && texture.readUInt32BE(20) >= 1112);
assert.equal(texture[25], 6, 'The base texture must retain its alpha channel');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { DAILY_ANIMATIONS, isDailyAnimation, sampleDaFeiYuMotion } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
const middle = [];
for (const [name, { duration }] of Object.entries(DAILY_ANIMATIONS)) {
  assert.ok(isDailyAnimation(name));
  for (let time = 0; time <= duration + 400; time += 40) {
    const pose = sampleDaFeiYuMotion(name, time);
    for (const value of [pose.x, pose.y, pose.tilt, pose.tailX, pose.tailY, pose.gazeX, pose.gazeY, ...pose.left, ...pose.right]) assert.ok(Number.isFinite(value), `${name} at ${time}`);
    for (const key of ['phone', 'tailContact', 'bubble', 'bubbleLift', 'bubblePop', 'surprise', 'mouthOpen', 'mouthPucker']) assert.ok(pose[key] >= 0 && pose[key] <= 1, `${name}: ${key}`);
    assert.equal(pose.squash, 0, 'Daily gestures must preserve body proportions');
    for (const value of [...pose.left, ...pose.right]) assert.ok(value >= 0 && value <= 1);
  }
  for (const time of [0, duration, duration + 400]) {
    const pose = sampleDaFeiYuMotion(name, time);
    assert.deepEqual([pose.x, pose.y, pose.tilt, pose.tailX, pose.tailY, pose.gazeX], [0, 0, 0, 0, 0, 0]);
    assert.deepEqual(pose.left, [0.33, 0.76]);
    assert.deepEqual(pose.right, [0.67, 0.76]);
    assert.equal(pose.face, 'idle');
    for (const key of ['gazeY', 'phone', 'tailContact', 'bubble', 'bubblePop', 'surprise']) assert.equal(pose[key], 0, `${name} leaves a visible prop behind`);
    assert.ok(pose.mouthOpen < 1e-6 && pose.mouthPucker < 1e-6, `${name} leaves the mouth active`);
  }
  middle.push(JSON.stringify(sampleDaFeiYuMotion(name, duration / 2)));
}
assert.equal(new Set(middle).size, Object.keys(DAILY_ANIMATIONS).length, 'Gestures must have different poses');
const menu = readFileSync(new URL('../menu.html', import.meta.url), 'utf8');
for (const name of Object.keys(DAILY_ANIMATIONS)) assert.ok(menu.includes(`data-daily-animation="${name}"`), `Missing preview: ${name}`);
for (const name of ['__proto__', 'constructor', 'missing', null, 5]) assert.equal(isDailyAnimation(name), false);
assert.ok(sampleDaFeiYuMotion('look-around', 900).gazeX < 0);
assert.ok(sampleDaFeiYuMotion('look-around', 2300).gazeX > 0);
assert.equal(sampleDaFeiYuMotion('phone', 1800).phone, 1);
assert.ok(sampleDaFeiYuMotion('phone', 3800).phone < 0.5);
assert.equal(sampleDaFeiYuMotion('tail-play', 2300).tailContact, 1);
assert.equal(sampleDaFeiYuMotion('tail-play', 2300).tailInFront, true);
assert.ok(sampleDaFeiYuMotion('peek', 1800).y > 100 && sampleDaFeiYuMotion('peek', 1800).y < 140, 'Peek raises the real face above the keyboard');
assert.equal(sampleDaFeiYuMotion('bubble', 3000).bubble, 0);
assert.ok(sampleDaFeiYuMotion('bubble', 3100).bubblePop > 0);
assert.equal(sampleDaFeiYuMotion('wave', 1300).face, 'happy');
assert.notEqual(sampleDaFeiYuMotion('wave', 800).mouthOpen, sampleDaFeiYuMotion('wave', 1300).mouthOpen, 'The wave smile must animate');
assert.ok(sampleDaFeiYuMotion('doze', 500).mouthOpen > 0.9, 'Yawning opens the mouth');
assert.ok(sampleDaFeiYuMotion('doze', 4000).mouthOpen > 0, 'Sleeping has gentle mouth movement');
assert.ok(sampleDaFeiYuMotion('bubble', 1000).mouthPucker > 0.9, 'Blowing bubbles purses the lips');
for (const [phase, time] of [['stretch', 1500], ['rub-eyes', 1300], ['doze', 4000]]) {
  assert.equal(sampleDaFeiYuMotion(phase, time).face, 'blink', `${phase} must share the regular eyelid animation`);
}
// Exercise the real controller without loading image assets or a desktop window.
const previousWindow = globalThis.window;
const previousImage = globalThis.Image;
const motionPreference = { matches: false };
globalThis.window = { matchMedia: () => motionPreference };
globalThis.Image = class { set src(value) {} };
try {
  const motionUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
  const faceSource = readFileSync(new URL('../src/dafeiyuFace.ts', import.meta.url), 'utf8');
  const faceJs = ts.transpileModule(faceSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const faceUrl = `data:text/javascript;base64,${Buffer.from(faceJs).toString('base64')}`;
  const rendererSource = readFileSync(new URL('../src/dafeiyuRenderer.ts', import.meta.url), 'utf8')
    .replace(/import (\w+) from '[^']+\.png';/g, "const $1 = '';")
    .replaceAll("'./dafeiyuMotion'", JSON.stringify(motionUrl))
    .replaceAll("'./dafeiyuFace'", JSON.stringify(faceUrl));
  const rendererJs = ts.transpileModule(rendererSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const { DaFeiYuRenderer } = await import(`data:text/javascript;base64,${Buffer.from(rendererJs).toString('base64')}`);
  const renderer = new DaFeiYuRenderer();
  assert.equal(new Set(Object.values(renderer.sprites)).size, 1, 'Expressions must share the high-resolution body');
  const image = renderer.sprites.idle;
  Object.assign(image, { naturalWidth: 1124, naturalHeight: 1399, complete: false });
  image.complete = true;
  assert.equal(renderer.face.render(image, 'idle', 0, 0, 100), image, 'Neutral face uses the untouched source');
  image.complete = false;
  assert.equal(renderer.face.render(image, 'blink', 3, 2, 200), image, 'Unloaded images do not allocate a renderer');
  image.complete = true;
  const oldDocument = globalThis.document;
  const oldWarn = console.warn;
  globalThis.document = { createElement: () => ({ getContext: () => null }) };
  console.warn = () => {};
  try {
    assert.equal(renderer.face.render(image, 'blink', 0, 0, 300), image, 'Unsupported GPUs keep the source instead of painting patches');
  } finally { globalThis.document = oldDocument; console.warn = oldWarn; }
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
  renderer.update(.016, now + 800, { ...layout, mouseActiveAt: now + 700 });
  assert.equal(renderer.hasDailyAnimation, true, 'Moving the mouse does not cancel an explicit preview');
  renderer.update(.016, now + 1100, { ...layout, mouseClickAt: now + 950 });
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
  assert.equal(renderer.previewDailyAnimation('phone', now + 64000, layout), true);
  renderer.update(.016, now + 65200, { ...layout, mouseActiveAt: now + 65100 });
  assert.equal(renderer.hasDailyAnimation, true, 'The phone hides with an animation instead of disappearing');
  renderer.update(.016, now + 65300, { ...layout, privacyMode: true });
  assert.equal(renderer.hasDailyAnimation, false, 'Privacy immediately preempts phone hiding');
} finally {
  globalThis.window = previousWindow;
  globalThis.Image = previousImage;
}
console.log('Eight animation timelines, props, preview bindings and priority checks passed');
