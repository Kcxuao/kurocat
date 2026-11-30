const vertexSource = `
attribute vec2 position;
varying vec2 uv;
void main() {
  uv = (position + 1.0) * 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}`;

export const DAFEIYU_MOUTH = [108.3 / 224, 151.0 / 278] as const;

const fragmentSource = `
precision highp float;
uniform sampler2D image;
uniform vec2 gaze;
uniform float blink;
uniform float happy;
uniform vec3 mouth;
varying vec2 uv;

vec4 sampleImage(vec2 p) {
  return texture2D(image, vec2(p.x / 224.0, 1.0 - p.y / 278.0));
}

vec4 drawEye(vec2 p, vec4 original, vec2 eye) {
  vec2 distance = (p - vec2(eye.x, eye.y - 1.5)) / vec2(21.5, 18.0);
  float mask = 1.0 - smoothstep(0.9, 1.0, length(distance));
  if (mask <= 0.0) return original;
  bool fringe = (p.x >= 96.0 && p.x <= 122.0 && p.y <= 141.0)
    || ((p.x <= 69.0 || p.x >= 149.0) && p.y <= 146.0)
    || p.y < eye.y - 12.0;
  // Hair overlapping the eyes stays attached to the original head.
  if (fringe && original.b > original.r + 0.015 && original.b > original.g) return original;

  float iris = 1.0 - smoothstep(0.4, 1.0, length((p - eye) / vec2(14.0, 13.0)));
  vec4 openEye = sampleImage(p - gaze * 0.65 * iris * (1.0 - blink));
  if (blink < 0.001) return mix(original, openEye, mask);

  float dx = p.x - eye.x;
  float curve = mix(2.0, -3.0, happy) * max(0.0, 1.0 - pow(dx / 17.0, 2.0));
  float sourceTop = eye.y - 14.5;
  float sourceBottom = eye.y + 11.0;
  float center = mix((sourceTop + sourceBottom) * 0.5, eye.y + 1.0 + curve, blink);
  float halfHeight = mix(12.75, 0.35, blink);
  float upper = center - halfHeight;
  float lower = center + halfHeight;
  float opening = smoothstep(upper - 0.35, upper + 0.35, p.y)
    * (1.0 - smoothstep(lower - 0.35, lower + 0.35, p.y));
  opening *= 1.0 - blink * smoothstep(12.0, 16.0, abs(dx));
  vec2 source = vec2(p.x, mix(sourceTop, sourceBottom, clamp((p.y - upper) / (lower - upper), 0.0, 1.0)));
  source -= gaze * 0.65 * iris * (1.0 - blink);

  vec3 skinTop = sampleImage(vec2(110.0, 149.0)).rgb;
  vec3 skinBottom = sampleImage(vec2(eye.x, eye.y + 17.0)).rgb;
  vec3 skin = mix(skinTop, skinBottom, smoothstep(eye.y - 18.0, eye.y + 18.0, p.y));
  vec3 color = mix(skin, sampleImage(source).rgb, opening);
  float lash = (1.0 - smoothstep(0.65, 1.15, abs(p.y - center)))
    * (1.0 - smoothstep(12.0, 17.0, abs(dx))) * smoothstep(0.75, 0.98, blink);
  color = mix(color, vec3(0.16, 0.10, 0.14), lash);
  vec4 eyelids = vec4(color, original.a);
  return mix(openEye, eyelids, mask * smoothstep(0.0, 0.12, blink));
}

vec4 drawMouth(vec2 p, vec4 original) {
  float strength = max(mouth.x, max(mouth.y, mouth.z));
  if (strength < 0.001) return original;
  vec2 local = p - vec2(108.3, 151.0);
  float mask = 1.0 - smoothstep(0.75, 1.0, length(local / vec2(8.0, 6.5)));
  if (mask <= 0.0) return original;
  float active = smoothstep(0.0, 0.08, strength);
  vec3 skinTop = sampleImage(vec2(103.3, 148.0)).rgb;
  vec3 skinBottom = sampleImage(vec2(113.3, 153.0)).rgb;
  vec3 skin = mix(skinTop, skinBottom, smoothstep(-5.0, 5.0, local.y));
  vec3 color = mix(original.rgb, skin, mask * active);

  float width = 1.1 + mouth.y * 3.6;
  float curve = mouth.y * 1.7 * max(0.0, 1.0 - pow(local.x / width, 2.0));
  float line = (1.0 - smoothstep(0.25, 0.65, abs(local.y - curve)))
    * (1.0 - smoothstep(width - 0.4, width + 0.3, abs(local.x)));
  float opened = smoothstep(0.03, 0.14, max(mouth.x, mouth.z));
  color = mix(color, vec3(0.48, 0.23, 0.20), line * mask * active * (1.0 - opened));

  float rx = mix(max(width, 1.6 + mouth.x * 1.2), 1.6, mouth.z);
  float ry = max(0.2, mouth.x * 3.8 + mouth.y * 0.8 + mouth.z * 1.2);
  float center = mouth.y * 0.1 + mouth.x * 0.15;
  float upperRadius = mix(ry, 0.4, mouth.y);
  float distance = length(vec2(local.x / rx, (local.y - center) / (local.y < center ? upperRadius : ry)));
  float edge = 1.0 - smoothstep(0.85, 1.1, distance);
  vec3 inside = mix(vec3(0.32, 0.14, 0.20), vec3(0.72, 0.37, 0.45), smoothstep(center, center + ry, local.y));
  vec3 lips = mix(vec3(0.43, 0.20, 0.23), inside, 1.0 - smoothstep(0.72, 0.94, distance));
  color = mix(color, lips, edge * opened * mask * active);
  return vec4(color, original.a);
}

void main() {
  vec2 p = vec2(uv.x, 1.0 - uv.y) * vec2(224.0, 278.0);
  vec4 color = sampleImage(p);
  color = drawEye(p, color, vec2(84.5, 135.4));
  color = drawEye(p, color, vec2(133.5, 135.2));
  color = drawMouth(p, color);
  gl_FragColor = color;
}`;

interface Surface {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  texture: WebGLTexture;
  gaze: WebGLUniformLocation | null;
  blink: WebGLUniformLocation | null;
  happy: WebGLUniformLocation | null;
  mouth: WebGLUniformLocation | null;
}

function createSurface(): Surface {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL is unavailable');
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Cannot allocate face shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const error = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(error ?? 'Cannot compile face shader');
    }
    return shader;
  };
  const vertex = compile(gl.VERTEX_SHADER, vertexSource);
  const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) throw new Error('Cannot allocate face program');
  gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
  gl.deleteShader(vertex); gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const error = gl.getProgramInfoLog(program); gl.deleteProgram(program);
    throw new Error(error ?? 'Cannot link face program');
  }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  const texture = gl.createTexture();
  if (!buffer || !texture) throw new Error('Cannot allocate face texture');
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'position');
  gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.uniform1i(gl.getUniformLocation(program, 'image'), 0);
  return { canvas, gl, program, texture, gaze: gl.getUniformLocation(program, 'gaze'), blink: gl.getUniformLocation(program, 'blink'), happy: gl.getUniformLocation(program, 'happy'), mouth: gl.getUniformLocation(program, 'mouth') };
}

export class DaFeiYuFace {
  private surface: Surface | null = null;
  private source: HTMLImageElement | null = null;
  private unavailable = false;
  private closed = 0;
  private happy = 0;
  private mouth = new Float32Array(3);
  private lastAt = 0;

  render(image: HTMLImageElement, expression: 'idle' | 'blink' | 'shy' | 'happy', gazeX: number, gazeY: number, now: number, mouthOpen = 0, pucker = 0): CanvasImageSource {
    if (!image.complete || !image.naturalWidth) return image;
    const dt = this.lastAt ? Math.max(0, Math.min(0.05, (now - this.lastAt) / 1000)) : 1 / 60;
    this.lastAt = now;
    const closing = expression === 'blink' || expression === 'happy';
    this.closed += ((closing ? 1 : 0) - this.closed) * (1 - Math.exp(-35 * dt));
    this.happy += ((expression === 'happy' ? 1 : 0) - this.happy) * (1 - Math.exp(-22 * dt));
    const targets = [mouthOpen || (expression === 'happy' ? 0.35 + Math.sin(now * 0.008) * 0.10 : 0), expression === 'happy' ? 1 : expression === 'shy' ? 0.2 : 0, pucker];
    for (let i = 0; i < this.mouth.length; i++) {
      this.mouth[i] += (Math.max(0, Math.min(1, targets[i])) - this.mouth[i]) * (1 - Math.exp(-22 * dt));
    }
    if (!closing && this.closed < 0.001 && Math.hypot(gazeX, gazeY) < 0.02 && this.mouth.every(value => value < 0.001)) return image;
    if (this.unavailable) return image;
    try {
      this.surface ??= createSurface();
      const { canvas, gl, program, texture } = this.surface;
      // shortcut: a lost GPU context keeps the original face until app reload, without painting fallback patches.
      if (gl.isContextLost()) return image;
      if (this.source !== image) {
        canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        this.source = image;
      }
      gl.viewport(0, 0, canvas.width, canvas.height); gl.useProgram(program);
      gl.uniform2f(this.surface.gaze, gazeX, gazeY);
      gl.uniform1f(this.surface.blink, this.closed);
      gl.uniform1f(this.surface.happy, this.happy);
      gl.uniform3fv(this.surface.mouth, this.mouth);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return canvas;
    } catch (error) {
      this.unavailable = true;
      console.warn('Dafeiyu face animation unavailable; preserving original texture.', error);
      return image;
    }
  }
}
