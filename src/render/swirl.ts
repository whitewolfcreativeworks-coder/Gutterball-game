import { Color, DoubleSide, ShaderMaterial, type Side } from 'three';

/**
 * THE COUPLER'S SWIRL as a material of its own (v26), for the finish: the vortex tube that
 * carries you from the finish line into the machine, the chamber round the machine, the
 * wishing-well funnel. The same slowly swirling neon as where two gutters meet (fractal.ts,
 * fxJunction), laid out by position in the world, in the world's own colours, so the finish
 * looks like the rest of the ride. Optional warp rings rush along the surface's length (its
 * uv.y), and it can fade out towards one end (uv.y from fade[0] to fade[1]).
 */
export interface SwirlOptions { side?: Side; rings?: number; fade?: [number, number]; dim?: number; scale?: number }

export function swirlMaterial(a: number, b: number, o: SwirlOptions = {}): ShaderMaterial {
  const fade = o.fade ?? [0, 0];
  return new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uA: { value: new Color(a) }, uB: { value: new Color(b) },
      uRings: { value: o.rings ?? 0 }, uFade0: { value: fade[0] }, uFade1: { value: fade[1] },
      uDim: { value: o.dim ?? 1 }, uScale: { value: o.scale ?? 0.12 }, uRush: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vW; varying vec2 vUv;
      void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uRings, uFade0, uFade1, uDim, uScale, uRush;
      uniform vec3 uA, uB;
      varying vec3 vW; varying vec2 vUv;
      // integer hash: "lowbias32" mixing function (C. Wellons, public domain)
      uint sw_h(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
      float sw_h3(vec3 c) { uint h = sw_h(uint(int(c.x) + 65536) * 1973u ^ sw_h(uint(int(c.y) + 65536) * 9277u ^ sw_h(uint(int(c.z) + 65536) * 26699u))); return float(h & 0xffffu) / 65535.0; }
      float sw_n3(vec3 p) {
        vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(sw_h3(i), sw_h3(i + vec3(1, 0, 0)), f.x), mix(sw_h3(i + vec3(0, 1, 0)), sw_h3(i + vec3(1, 1, 0)), f.x), f.y),
                   mix(mix(sw_h3(i + vec3(0, 0, 1)), sw_h3(i + vec3(1, 0, 1)), f.x), mix(sw_h3(i + vec3(0, 1, 1)), sw_h3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
      }
      vec3 sw_hue(vec3 c, float a) { const vec3 k = vec3(0.57735); float ca = cos(a); return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca); }
      void main() {
        float t = uTime;
        vec3 q = vW * uScale;
        q += 1.3 * vec3(sin(q.y * 0.9 + t * 0.8), sin(q.z * 0.9 - t * 0.7), sin(q.x * 0.9 + t * 0.6));
        q += 0.7 * vec3(sin(q.z * 1.7 - t * 1.1), sin(q.x * 1.7 + t * 0.9), sin(q.y * 1.7 - t * 1.2));
        float n = 0.6 * sw_n3(q) + 0.3 * sw_n3(q * 2.1 + 3.7) + 0.1 * sw_n3(q * 4.3 - 1.9);
        float lines = smoothstep(0.40, 0.47, abs(fract(n * 7.0 - t * 0.4) - 0.5));
        float glow = smoothstep(0.45, 0.85, n);
        vec3 col = sw_hue(mix(uB, uA, glow), 0.08 * (t * 0.9 + n * 3.0));
        float k = 0.03 + 0.55 * glow * glow + 1.1 * lines;
        float ring = uRings > 0.0 ? pow(0.5 + 0.5 * sin(vUv.y * uRings * 6.2832 - t * (3.0 + uRush)), 12.0) : 0.0;
        vec3 em = (col * k + sw_hue(mix(uA, uB, 0.3), t * 0.3) * ring * 1.3) * uDim;
        float pk = max(em.r, max(em.g, em.b));
        em = em / (1.0 + pk * 0.8) * 1.6;
        float a = uFade1 > uFade0 ? 1.0 - smoothstep(uFade0, uFade1, vUv.y) : 1.0;
        gl_FragColor = vec4(em, a);
      }`,
    side: o.side ?? DoubleSide,
    transparent: fade[1] > fade[0],
    depthWrite: !(fade[1] > fade[0]),
  });
}
