import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, Group, Points, ShaderMaterial, Vector3, type PerspectiveCamera, type WebGLRenderer } from 'three';
import type { Course } from '../track/track';

/**
 * THE ORBS, drawn (v20). Every orb on the course is one point sprite: a
 * white-hot glassy bead inside a soft halo, gently breathing. A halo colour
 * per world that stands out against that world's own gutter glow (cyan on the
 * warm worlds, gold on the cool ones). In FLOW they all flush hot pink and pulse.
 *
 * Catching one: it vanishes, a spark streaks into the ball (the pull) and a
 * little burst of sparks scatters along your path. All of it is two draw calls.
 */
const WARM = new Set(['wood', 'sand', 'stone', 'grating', 'mud']);
const SPARKS = 160;

const orbVert = /* glsl */ `
  attribute float aAlive;
  attribute float aPhase;
  uniform float uTime, uScale, uSize, uFlow, uMaxPt;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float z = -mv.z;
    float pulse = 1.0 + (0.1 + 0.15 * uFlow) * sin(uTime * (5.0 + 5.0 * uFlow) + aPhase);
    // never a screenful as the camera passes one; faint far away
    vAlpha = aAlive * clamp((z - 2.0) / 5.0, 0.0, 1.0) * clamp(1.0 - (z - 260.0) / 160.0, 0.0, 1.0);
    gl_PointSize = vAlpha > 0.0 ? min(uMaxPt, uSize * (1.0 + 0.3 * uFlow) * pulse * uScale / max(z, 0.1)) : 0.0;
  }`;
const orbFrag = /* glsl */ `
  uniform vec3 uColor, uFlowColor;
  uniform float uFlow;
  varying float vAlpha;
  void main() {
    vec2 q = gl_PointCoord * 2.0 - 1.0;
    float d = length(q);
    if (d > 1.0) discard;
    vec3 col = mix(uColor, uFlowColor, uFlow);
    // the halo
    float halo = exp(-d * d * 4.5) * 0.75;
    // the bead: a lit glass sphere a third of the sprite across
    float r = d / 0.34;
    float bead = 0.0; vec3 beadCol = vec3(0.0);
    if (r < 1.0) {
      vec3 n = vec3(q / 0.34, sqrt(1.0 - r * r));
      float lit = 0.55 + 0.45 * dot(n, normalize(vec3(-0.4, 0.6, 0.7)));
      float spec = pow(max(0.0, dot(n, normalize(vec3(-0.35, 0.5, 0.8)))), 28.0);
      beadCol = mix(col, vec3(1.0), 0.55) * lit + vec3(spec) * 1.4;
      bead = smoothstep(1.0, 0.86, r);
    }
    vec3 c = col * halo + beadCol * bead;
    gl_FragColor = vec4(c * vAlpha * 1.8, 1.0); // (bright past white: the bloom makes them shine)
  }`;
const sparkVert = /* glsl */ `
  attribute float aLife;
  uniform float uScale;
  varying float vLife;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    vLife = aLife;
    gl_PointSize = aLife > 0.0 ? min(64.0, (0.25 + 0.55 * aLife) * uScale / max(-mv.z, 0.1)) : 0.0;
  }`;
const sparkFrag = /* glsl */ `
  uniform vec3 uColor;
  varying float vLife;
  void main() {
    float d = length(gl_PointCoord * 2.0 - 1.0);
    if (d > 1.0 || vLife <= 0.0) discard;
    float a = exp(-d * d * 5.0) * vLife;
    gl_FragColor = vec4(mix(uColor, vec3(1.0), 0.5 * vLife) * a, 1.0);
  }`;

export class OrbView {
  readonly group = new Group();
  private orbs: Points;
  private mat: ShaderMaterial;
  private alive: BufferAttribute;
  /** Where each gutter's orbs start in the one big buffer. */
  private offset: number[] = [];
  private course: Course;
  private sparks: Points;
  private sparkMat: ShaderMaterial;
  private sp: Float32Array;     // spark positions
  private sv: Float32Array;     // velocities
  private sl: BufferAttribute;  // life 0..1
  private st: Uint8Array;       // 1 = a pull spark: flies to the ball rather than scattering
  private next = 0;
  private flowK = 0;
  private maxPt = 256;

  constructor(course: Course, worldId: string, renderer?: WebGLRenderer) {
    this.course = course;
    const all = course.all.map((t) => t.orbs);
    let n = 0;
    for (const o of all) { this.offset.push(n); n += o?.n ?? 0; }
    const pos = new Float32Array(Math.max(1, n) * 3), alive = new Float32Array(Math.max(1, n)), phase = new Float32Array(Math.max(1, n));
    all.forEach((o, k) => {
      if (!o) return;
      pos.set(o.pos, this.offset[k] * 3);
      for (let i = 0; i < o.n; i++) { alive[this.offset[k] + i] = 1; phase[this.offset[k] + i] = (o.s[i] * 0.37) % 6.283; }
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    this.alive = new BufferAttribute(alive, 1);
    g.setAttribute('aAlive', this.alive);
    g.setAttribute('aPhase', new BufferAttribute(phase, 1));
    try { const gl = renderer?.getContext(); if (gl) this.maxPt = Math.min(512, (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array)[1] || 256); } catch { /* headless */ }
    const col = new Color(WARM.has(worldId) ? 0x6ff4ff : 0xffcf3a);
    this.mat = new ShaderMaterial({
      vertexShader: orbVert, fragmentShader: orbFrag, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false, toneMapped: false,
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uSize: { value: 3.6 }, uFlow: { value: 0 }, uMaxPt: { value: this.maxPt }, uColor: { value: col }, uFlowColor: { value: new Color(0xff4fd8) } },
    });
    this.orbs = new Points(g, this.mat);
    this.orbs.frustumCulled = false;
    this.orbs.renderOrder = 4;
    this.group.add(this.orbs);
    // sparks
    this.sp = new Float32Array(SPARKS * 3); this.sv = new Float32Array(SPARKS * 3); this.st = new Uint8Array(SPARKS);
    const sg = new BufferGeometry();
    sg.setAttribute('position', new BufferAttribute(this.sp, 3));
    this.sl = new BufferAttribute(new Float32Array(SPARKS), 1);
    sg.setAttribute('aLife', this.sl);
    this.sparkMat = new ShaderMaterial({
      vertexShader: sparkVert, fragmentShader: sparkFrag, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false, toneMapped: false,
      uniforms: { uScale: { value: 600 }, uColor: { value: col.clone() } },
    });
    this.sparks = new Points(sg, this.sparkMat);
    this.sparks.frustumCulled = false;
    this.sparks.renderOrder = 5;
    this.group.add(this.sparks);
  }

  /** An orb was caught (the ORB event's source: "gutter:orb"): the pull and the burst. */
  caught(source: string | undefined, ballV: Vector3) {
    if (!source) return;
    const [k, i] = source.split(':').map(Number);
    const tr = this.course.all[k]?.orbs;
    if (!tr || !(i < tr.n)) return;
    const x = tr.pos[i * 3], y = tr.pos[i * 3 + 1], z = tr.pos[i * 3 + 2];
    for (let j = 0; j < 7; j++) {
      const q = this.next; this.next = (this.next + 1) % SPARKS;
      this.sp[q * 3] = x; this.sp[q * 3 + 1] = y; this.sp[q * 3 + 2] = z;
      const pull = j === 0;
      this.st[q] = pull ? 1 : 0;
      // the burst rides along with you (most of your speed), scattering a few m/s
      const a = Math.random() * 6.283, b = Math.random() * 2 - 1, sp = 3 + Math.random() * 5;
      this.sv[q * 3] = ballV.x * 0.85 + Math.cos(a) * Math.sqrt(1 - b * b) * sp;
      this.sv[q * 3 + 1] = ballV.y * 0.85 + b * sp + 2;
      this.sv[q * 3 + 2] = ballV.z * 0.85 + Math.sin(a) * Math.sqrt(1 - b * b) * sp;
      this.sl.setX(q, 1);
    }
    this.sl.needsUpdate = true;
  }

  update(dt: number, time: number, cam: PerspectiveCamera, viewH: number, flow: boolean, ballP: Vector3) {
    // which are still there (a restart brings them all back)
    const all = this.course.all;
    let dirty = false;
    for (let k = 0; k < all.length; k++) {
      const o = all[k].orbs; if (!o) continue;
      const off = this.offset[k], arr = this.alive.array as Float32Array;
      for (let i = 0; i < o.n; i++) { const want = o.taken[i] ? 0 : 1; if (arr[off + i] !== want) { arr[off + i] = want; dirty = true; } }
    }
    if (dirty) this.alive.needsUpdate = true;
    const scale = viewH / (2 * Math.tan((cam.fov * Math.PI) / 360));
    this.flowK += ((flow ? 1 : 0) - this.flowK) * Math.min(1, dt * 4);
    const u = this.mat.uniforms;
    u.uTime.value = time; u.uScale.value = scale; u.uFlow.value = this.flowK;
    this.sparkMat.uniforms.uScale.value = scale;
    (this.sparkMat.uniforms.uColor.value as Color).copy(u.uColor.value as Color).lerp(u.uFlowColor.value as Color, this.flowK);
    // sparks
    let live = false;
    const life = this.sl.array as Float32Array;
    for (let q = 0; q < SPARKS; q++) {
      if (life[q] <= 0) continue;
      live = true;
      if (this.st[q]) {
        // the pull: straight into the ball, fast
        life[q] -= dt * 7;
        const k = Math.min(1, dt * 22);
        this.sp[q * 3] += (ballP.x - this.sp[q * 3]) * k; this.sp[q * 3 + 1] += (ballP.y - this.sp[q * 3 + 1]) * k; this.sp[q * 3 + 2] += (ballP.z - this.sp[q * 3 + 2]) * k;
      } else {
        life[q] -= dt * 2.2;
        this.sp[q * 3] += this.sv[q * 3] * dt; this.sp[q * 3 + 1] += this.sv[q * 3 + 1] * dt; this.sp[q * 3 + 2] += this.sv[q * 3 + 2] * dt;
        this.sv[q * 3 + 1] -= 6 * dt;
      }
      if (life[q] < 0) life[q] = 0;
    }
    if (live) { this.sl.needsUpdate = true; (this.sparks.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true; }
  }

  dispose() {
    this.orbs.geometry.dispose(); this.mat.dispose();
    this.sparks.geometry.dispose(); this.sparkMat.dispose();
  }
}
