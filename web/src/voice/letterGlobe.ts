// The call's avatar: the canvas agent as a folded globe of tiny capitals spelling what stands out
// in what was just said, drawn with WebGL (three.js, bundled) so thousands of letters move
// smoothly. Drag it to spin it; let go and it coasts, then turns slowly back. Its pace follows the
// call: slow while listening, quicker while thinking, rippling while it speaks, a few letters in
// the highlight while it acts. With reduced motion it draws one still frame.
//
// Adapted from voicestage by snek-git, used with permission (web/js/avatar/globe.js, itself a
// port of axolotl's GlyphGlobe). The simplex noise is Ashima Arts' and Stefan Gustavson's (MIT).
// See NOTICE.
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, PerspectiveCamera, Points, Scene, ShaderMaterial, WebGLRenderer,
} from 'three';
import type { Turn } from './transcript.ts';

export type GlobeMood = 'connecting' | 'listening' | 'thinking' | 'speaking' | 'acting' | 'muted' | 'ended';

// ---- the words ----

/** The conversation's words, in order, without the punctuation around them. */
export const wordsOf = (turns: readonly Turn[]) =>
  turns.flatMap((turn) => turn.text.split(/\s+/)
    .map((raw) => raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((text) => text.length > 1)
    .map((text) => ({ text, speaker: turn.speaker })));

const SMALL_WORDS = new Set(
  "the a an and or but to of in on at for with from by is are was were be been it its this that these those you your we our us me my i i'm i've can could would should do does did have has had how what which who will just not no yes so then than there here up out about across into over also okay ok let's".split(' '),
);

/** Whether a word carries the conversation: a number, a name, or a longer word that is not small. */
export const standsOut = (word: string) => /\d/.test(word) || (!SMALL_WORDS.has(word.toLowerCase()) && (word.length >= 5 || /^\p{Lu}/u.test(word)));

/** The newest distinct words that stand out, two from each side, newest first; the agent's name
    until there are any. */
export function mentioned(words: { text: string; speaker: Turn['speaker'] }[], perSpeaker = 2): string[] {
  const found: string[] = [];
  const counted = { owner: 0, agent: 0 };
  for (let i = words.length - 1; i >= 0 && (counted.owner < perSpeaker || counted.agent < perSpeaker); i--) {
    const { text, speaker } = words[i]!;
    const word = text.toLowerCase();
    if (counted[speaker] >= perSpeaker || !standsOut(text) || found.includes(word)) continue;
    found.push(word);
    counted[speaker]++;
  }
  return found.length ? found : ['canvas', 'agent'];
}

// ---- the form: layout, pace and spin ----

const STRAYS = [...'#%&*+=/<>?@$~^|:;0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const BROKEN_LETTERS = 0.45;
const GLOBE_REACH = 0.88;

interface Pace { speed: number; ripple: number; alpha: number; beam: number; talk: number }
const PACE: Record<GlobeMood, Pace> = {
  listening: { speed: 0.4, ripple: 0.8, alpha: 0.85, beam: 0, talk: 0 },
  speaking: { speed: 1.4, ripple: 1.6, alpha: 1, beam: 0, talk: 1 },
  thinking: { speed: 1.1, ripple: 1.1, alpha: 1, beam: 0, talk: 0 },
  acting: { speed: 1.2, ripple: 1.2, alpha: 1, beam: 0.3, talk: 0 },
  connecting: { speed: 0.5, ripple: 0.5, alpha: 0.6, beam: 0, talk: 0 },
  muted: { speed: 0.15, ripple: 0.4, alpha: 0.35, beam: 0, talk: 0 },
  ended: { speed: 0, ripple: 0, alpha: 0.25, beam: 0, talk: 0 },
};
interface Clock extends Pace { t: number; moved: number }
const steadyClock = (mood: GlobeMood, t: number): Clock => ({ t, moved: t * PACE[mood].speed, ...PACE[mood] });
const EASE_SECONDS = 0.2;

function easeClock(clock: Clock, mood: GlobeMood, dt: number): Clock {
  const target = PACE[mood];
  const k = 1 - Math.exp(-dt / EASE_SECONDS);
  const ease = (from: number, to: number) => from + (to - from) * k;
  const speed = ease(clock.speed, target.speed);
  return { t: clock.t + dt, moved: clock.moved + dt * speed, speed, ripple: ease(clock.ripple, target.ripple), alpha: ease(clock.alpha, target.alpha), beam: ease(clock.beam, target.beam), talk: ease(clock.talk, target.talk) };
}

/** A rise and fall on the rhythm of speech: not the call's sound, but its feel. */
const speechPulse = (t: number) => 0.5 * Math.sin(t * 2.1) + 0.3 * Math.sin(t * 5.3 + 1) + 0.2 * Math.sin(t * 9.7 + 2);

function hash(n: number, seed: number): number {
  let h = (n * 374761393 + seed * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Lines of letters from pole to pole, each one letter all the way down, spelling the words round the globe. */
export function globeLayout(words: string[], { meridians, rows, mix = 0 }: { meridians: number; rows: number; mix?: number }) {
  const line = [...words.map((word) => `${word.toUpperCase()} `).join('')];
  const letters = [...new Set([...line.filter((c) => c !== ' '), ...(mix > 0 ? STRAYS : [])])];
  const count = Math.max(1, Math.round(meridians / line.length)) * line.length;
  const wordAt = line.map((_, i) => line.slice(0, i).filter((c) => c === ' ').length);
  const positions: number[] = [];
  const glyphs: number[] = [];
  const seeds: number[] = [];
  for (let meridian = 0; meridian < count; meridian++) {
    const char = line[meridian % line.length]!;
    if (char === ' ') continue;
    const longitude = (meridian / count) * Math.PI * 2;
    for (let row = 0; row < rows; row++) {
      const latitude = (0.5 - (row + 0.5) / rows) * Math.PI * GLOBE_REACH;
      positions.push(Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude), Math.cos(latitude) * Math.cos(longitude));
      const n = meridian * 1000 + row;
      const word = Math.floor(meridian / line.length) * words.length + wordAt[meridian % line.length]!;
      const broken = hash(row * 10007 + word, 6) < mix && hash(n, 4) < BROKEN_LETTERS;
      glyphs.push(letters.indexOf(broken ? STRAYS[Math.floor(hash(n, 5) * STRAYS.length)]! : char));
      seeds.push(hash(n, 2));
    }
  }
  return { letters, positions: new Float32Array(positions), glyphs: new Float32Array(glyphs), seeds: new Float32Array(seeds) };
}

interface Spin { yaw: number; pitch: number; yawSpeed: number; pitchSpeed: number }
const RESTING_SPIN: Spin = { yaw: 0, pitch: 0, yawSpeed: 0, pitchSpeed: 0 };
const RADIANS_PER_PX = 0.02;
const MOST_PITCH = 1.2;
const COAST_SECONDS = 0.6;
const RETURN_SECONDS = 1.5;
const leanWithin = (p: number) => Math.max(-MOST_PITCH, Math.min(MOST_PITCH, p));

function dragSpin(spin: Spin, dx: number, dy: number, dt: number): Spin {
  const yaw = dx * RADIANS_PER_PX;
  const pitch = dy * RADIANS_PER_PX;
  return { yaw: spin.yaw + yaw, pitch: leanWithin(spin.pitch + pitch), yawSpeed: dt > 0 ? yaw / dt : spin.yawSpeed, pitchSpeed: dt > 0 ? pitch / dt : spin.pitchSpeed };
}

/** Still turning at its speed, which dies away, as it eases back the nearest way to where it was. */
function coastSpin(spin: Spin, dt: number): Spin {
  const slowing = Math.exp(-dt / COAST_SECONDS);
  const back = 1 - Math.exp(-dt / RETURN_SECONDS);
  const yaw = spin.yaw + spin.yawSpeed * dt;
  const home = Math.round(yaw / (Math.PI * 2)) * Math.PI * 2;
  const pitch = leanWithin(spin.pitch + spin.pitchSpeed * dt);
  return { yaw: yaw + (home - yaw) * back, pitch: pitch * (1 - back), yawSpeed: spin.yawSpeed * slowing, pitchSpeed: spin.pitchSpeed * slowing };
}

// ---- the scene ----

export interface GlobeTuning { lines: number; rows: number; letter: number }
/** Full size in the call layer; fewer, bigger letters on the 30 px button. */
export const LAYER_TUNING: GlobeTuning = { lines: 151, rows: 42, letter: 0.06 };
export const BUTTON_TUNING: GlobeTuning = { lines: 46, rows: 14, letter: 0.2 };

const TUNING = {
  width: 1.3, depth: 1.55, mix: 0.5, sway: 0.04, swayScale: 1, waves: 0, waveCount: 6, light: 1, glow: 0.6, wiggle: 0.075,
  troughs: 0.18, gaps: -0.1, gapScale: 1.5, gapPulse: 0.25, gapSpeed: 4, back: 0.5, meshSpeed: 0.5, rotationSpeed: 0.05,
};

/** The app's own inks: the foreground for the letters, the highlight for the few that light up. */
function inks(host: HTMLElement): { ink: string; beam: string } {
  const css = getComputedStyle(host);
  return { ink: css.getPropertyValue('--globe-ink').trim() || '#f1f1f1', beam: css.getPropertyValue('--globe-beam').trim() || '#b98ae8' };
}

const NOISE = `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
`;


// A slow field opens drifting gaps in the surface, so what is left of the lines reads as ribbons sweeping the globe.
const VERTEX = `
${NOISE}
uniform float uTime; uniform float uRipple; uniform float uAlpha; uniform float uBeam; uniform float uLetter;
uniform float uHeight; uniform float uSway; uniform float uSwayScale; uniform float uWiggle; uniform float uTroughs;
uniform float uGaps; uniform float uGapScale; uniform float uGapTime; uniform float uBack; uniform float uWaves;
uniform float uWaveCount; uniform float uLight; uniform float uGlow;
attribute float glyph; attribute float seed;
varying float vGlyph; varying float vAlpha; varying float vBeam; varying float vAngle;
vec3 fold(vec3 rest, float wave) {
  float latitude = asin(clamp(rest.y, -1.0, 1.0));
  float longitude = atan(rest.x, rest.z);
  vec3 around = vec3(cos(longitude), sin(longitude), latitude * 1.3);
  float flock = snoise(around * vec3(uSwayScale, uSwayScale, 1.3) + vec3(uTime * 0.12, -uTime * 0.08, uTime * 0.18));
  float wiggle = snoise(rest * vec3(1.0, 4.0, 1.0) + vec3(0.0, uTime * 0.4, 0.0));
  float lag = 2.0 * snoise(around * 0.8 + vec3(0.0, 0.0, uTime * 0.1));
  float waves = sin(latitude * uWaveCount + lag + uTime * 0.6);
  longitude += wave * (uSway * flock + uWiggle * wiggle + uWaves * waves);
  latitude += wave * 0.02 * snoise(rest * 1.2 + vec3(5.0 + uTime * 0.3));
  vec3 dir = vec3(cos(latitude) * sin(longitude), sin(latitude), cos(latitude) * cos(longitude));
  float trough = smoothstep(-0.2, 0.9, snoise(dir * 1.3 + vec3(0.0, uTime * 0.3, uTime * 0.2)));
  float ripple = 0.015 * snoise(dir * 3.0 - vec3(uTime * 0.25));
  return dir * (1.0 - wave * uTroughs * trough + ripple);
}
void main() {
  float wave = 0.5 + 0.5 * uRipple;
  vec3 p = fold(position, wave);
  vec3 east = normalize(vec3(position.z, 0.0, -position.x));
  vec3 north = cross(position, east);
  vec3 normal = normalize(cross(fold(normalize(position + east * 0.01), wave) - p, fold(normalize(position + north * 0.01), wave) - p));
  if (dot(normal, p) < 0.0) normal = -normal;
  vec3 facing = normalize(normalMatrix * normal);
  if (facing.z < 0.0) facing = -facing;
  float lit = max(dot(facing, normalize(vec3(-0.45, 0.55, 0.7))), 0.0);
  float light = mix(1.0, 0.2 + 1.0 * lit, uLight);
  vec4 view = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * view;
  gl_PointSize = uLetter * projectionMatrix[1][1] * 0.5 * uHeight / -view.z;
  float front = normalize(normalMatrix * position).z;
  float field = snoise(position * uGapScale + vec3(uGapTime * 0.15, uGapTime * 0.1, -uGapTime * 0.12));
  float gap = smoothstep(uGaps - 0.09, uGaps + 0.09, field);
  float alone = 1.0 - 0.7 * uGlow;
  vAlpha = uAlpha * gap * light * alone * (front > 0.0 ? 0.55 + 0.45 * front : uBack * (1.0 + 0.4 * front));
  vGlyph = glyph;
  vBeam = seed < uBeam ? 1.0 : 0.0;
  vAngle = 0.0;
}
`;

const FRAGMENT = `
uniform sampler2D uAtlas; uniform float uCells; uniform vec3 uInk; uniform vec3 uBeamInk;
varying float vGlyph; varying float vAlpha; varying float vBeam; varying float vAngle;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  p.y = -p.y;
  float c = cos(vAngle);
  float s = sin(vAngle);
  vec2 g = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);
  vec2 inCell = vec2(g.x + 0.5, 0.5 - g.y);
  if (any(lessThan(inCell, vec2(0.0))) || any(greaterThan(inCell, vec2(1.0)))) discard;
  vec2 cell = vec2(mod(vGlyph, uCells), floor(vGlyph / uCells));
  vec2 uv = vec2((cell.x + inCell.x) / uCells, 1.0 - (cell.y + inCell.y) / uCells);
  float a = texture2D(uAtlas, uv).a * vAlpha;
  if (a < 0.02) discard;
  gl_FragColor = vec4(mix(uInk, uBeamInk, vBeam), a);
  #include <colorspace_fragment>
}
`;

const ATLAS_CELL = 64;

function createScene(canvas: HTMLCanvasElement, tuning: GlobeTuning) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setClearColor(0x000000, 0);
  const camera = new PerspectiveCamera(30, 1, 0.1, 20);
  camera.position.z = 5.4;
  const names = ['uTime', 'uRipple', 'uAlpha', 'uBeam', 'uLetter', 'uSway', 'uSwayScale', 'uWiggle', 'uTroughs', 'uGaps', 'uGapScale', 'uGapTime', 'uBack', 'uWaves', 'uWaveCount', 'uLight', 'uGlow'];
  const uniforms: Record<string, { value: unknown }> = Object.fromEntries(names.map((n) => [n, { value: 0 }]));
  Object.assign(uniforms, { uHeight: { value: 1 }, uAtlas: { value: null }, uCells: { value: 1 }, uInk: { value: new Color() }, uBeamInk: { value: new Color() } });
  const material = new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms, transparent: true, depthTest: false, depthWrite: false, blending: AdditiveBlending });
  const geometry = new BufferGeometry();
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  const scene = new Scene();
  scene.add(points);
  let spelled = '';

  const setAttr = (name: string, values: Float32Array, size: number) => {
    const current = geometry.getAttribute(name) as BufferAttribute | undefined;
    if (current && current.array.length === values.length) {
      (current.array as Float32Array).set(values);
      current.needsUpdate = true;
    } else geometry.setAttribute(name, new BufferAttribute(values, size));
  };
  const atlas = (letters: string[]) => {
    const cells = Math.max(1, Math.ceil(Math.sqrt(letters.length)));
    const c = document.createElement('canvas');
    c.width = c.height = cells * ATLAS_CELL;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.font = `${ATLAS_CELL * 0.8}px 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    letters.forEach((l, i) => ctx.fillText(l, ((i % cells) + 0.5) * ATLAS_CELL, (Math.floor(i / cells) + 0.5) * ATLAS_CELL));
    return { texture: new CanvasTexture(c), cells };
  };

  return {
    spell(words: string[]): void {
      const key = words.join(' ');
      if (key === spelled) return;
      spelled = key;
      const layout = globeLayout(words, { meridians: tuning.lines, rows: tuning.rows, mix: TUNING.mix });
      const a = atlas(layout.letters);
      (uniforms.uAtlas!.value as CanvasTexture | null)?.dispose();
      uniforms.uAtlas!.value = a.texture;
      uniforms.uCells!.value = a.cells;
      setAttr('position', layout.positions, 3);
      setAttr('glyph', layout.glyphs, 1);
      setAttr('seed', layout.seeds, 1);
    },
    draw(width: number, height: number, clock: Clock, spin: Spin, ink: { ink: string; beam: string }): void {
      if (!width || !height) return;
      const u = uniforms as Record<string, { value: number }> & { uInk: { value: Color }; uBeamInk: { value: Color } };
      u.uTime!.value = clock.moved * TUNING.meshSpeed;
      u.uRipple!.value = clock.ripple;
      u.uAlpha!.value = clock.alpha;
      u.uBeam!.value = clock.beam;
      u.uLetter!.value = tuning.letter;
      u.uSway!.value = TUNING.sway;
      u.uSwayScale!.value = TUNING.swayScale;
      u.uWiggle!.value = TUNING.wiggle;
      u.uTroughs!.value = TUNING.troughs;
      u.uGaps!.value = TUNING.gaps + clock.talk * TUNING.gapPulse * speechPulse(clock.t);
      u.uGapScale!.value = TUNING.gapScale;
      u.uGapTime!.value = clock.moved * TUNING.gapSpeed;
      u.uBack!.value = TUNING.back;
      u.uWaves!.value = TUNING.waves;
      u.uWaveCount!.value = TUNING.waveCount;
      u.uLight!.value = TUNING.light;
      u.uGlow!.value = TUNING.glow;
      points.scale.set(TUNING.width, 1, TUNING.depth);
      points.rotation.y = clock.t * TUNING.rotationSpeed + spin.yaw;
      points.rotation.x = spin.pitch;
      const scale = devicePixelRatio || 1;
      if (renderer.getPixelRatio() !== scale || canvas.width !== Math.floor(width * scale)) {
        renderer.setPixelRatio(scale);
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      }
      u.uHeight!.value = height * scale;
      u.uInk.value.set(ink.ink);
      u.uBeamInk.value.set(ink.beam);
      renderer.render(scene, camera);
    },
    dispose(): void {
      (uniforms.uAtlas!.value as CanvasTexture | null)?.dispose();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      // dispose() keeps the context until garbage collection, and Chromium drops the oldest past 16.
      renderer.forceContextLoss();
    },
  };
}

const HELD_STILL_MS = 100;

export interface GlobeHandle {
  setMood(m: GlobeMood): void;
  setTurns(t: readonly Turn[] | null): void;
  stop(): void;
}

/**
 * Mounts the globe in `host`, which sets its size. Each mount draws on a canvas of its own, and
 * stopping frees its WebGL context for good. Without WebGL the host stays empty and the call goes on.
 */
export function mountGlobe(host: HTMLElement, opts: { tuning?: GlobeTuning; still?: boolean; spin?: boolean } = {}): GlobeHandle {
  const tuning = opts.tuning ?? LAYER_TUNING;
  let mood: GlobeMood = 'connecting';
  let turns: readonly Turn[] | null = null;
  let frame = 0;
  let dirty = true;
  const canvas = document.createElement('canvas');
  canvas.className = 'letter-globe-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  host.append(canvas);

  let spin = RESTING_SPIN;
  let hold: { x: number; y: number; at: number } | null = null;
  let spunAt: number | null = null;
  const down = (e: PointerEvent) => {
    host.setPointerCapture(e.pointerId);
    hold = { x: e.clientX, y: e.clientY, at: e.timeStamp };
    spin = { ...spin, yawSpeed: 0, pitchSpeed: 0 };
  };
  const move = (e: PointerEvent) => {
    if (!hold) return;
    spin = dragSpin(spin, e.clientX - hold.x, e.clientY - hold.y, (e.timeStamp - hold.at) / 1000);
    hold = { x: e.clientX, y: e.clientY, at: e.timeStamp };
    dirty = true;
  };
  const up = (e: PointerEvent) => {
    if (hold && e.timeStamp - hold.at > HELD_STILL_MS) spin = { ...spin, yawSpeed: 0, pitchSpeed: 0 };
    hold = null;
  };
  if (opts.spin !== false) {
    host.addEventListener('pointerdown', down);
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerup', up);
    host.addEventListener('pointercancel', up);
  }

  let scene: ReturnType<typeof createScene> | null = null;
  try {
    scene = createScene(canvas, tuning);
  } catch {
    canvas.remove();
  }
  const still = opts.still ?? (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  let clock: Clock | null = null;
  let last = performance.now();
  const tick = (now: number) => {
    if (!scene) return;
    if (!still) frame = requestAnimationFrame(tick);
    // Off screen the clock pauses, and carries on from the same moment when it is back.
    if (!host.isConnected || host.offsetParent === null) { last = now; return; }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    clock = still ? steadyClock(mood, 30) : easeClock(clock ?? steadyClock(mood, 0), mood, dt);
    if (!hold && spunAt !== null) spin = coastSpin(spin, clock.t - spunAt);
    spunAt = clock.t;
    scene.spell(mentioned(wordsOf(turns ?? [])));
    scene.draw(host.clientWidth, host.clientHeight, clock, spin, inks(host));
    dirty = false;
  };
  frame = requestAnimationFrame(tick);
  // Still, it redraws only when what it spells or its mood changes.
  const redraw = () => { if (still && scene) { dirty = true; cancelAnimationFrame(frame); frame = requestAnimationFrame(tick); } };

  return {
    setMood: (m) => { if (m !== mood) { mood = m; redraw(); } },
    setTurns: (t) => { turns = t; if (still) redraw(); },
    stop() {
      cancelAnimationFrame(frame);
      scene?.dispose();
      scene = null;
      canvas.remove();
      host.removeEventListener('pointerdown', down);
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerup', up);
      host.removeEventListener('pointercancel', up);
      void dirty;
    },
  };
}
