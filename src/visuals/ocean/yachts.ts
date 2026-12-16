import * as THREE from 'three';
import { createRng } from '../proceduralTextures';
import { geometryAsset, radialBranch } from './instances';
import type { Coast } from './coast';
import { shared, type Uniforms } from './sky';
import { shadows } from './shadow';
import { arrivalOffset, clamp, smooth, surfaceDisplacement, type WaveTrain } from './waveTrain';

const V = THREE.Vector3;
type Vector = THREE.Vector3;
const hullWhite = 0xf2f1e7,
  navy = 0x20344b,
  steel = 0xabb7bb,
  windowGlass = 0x193243,
  teak = 0xb88a59;
type Vessel = 'sloop' | 'cutter' | 'moored' | 'motor' | 'longtail' | 'jukung';
const vessels: Vessel[] = ['sloop', 'motor', 'longtail', 'cutter', 'moored'];
const localBoat = (v: Vessel) => v === 'longtail' || v === 'jukung';
const halfBeam = (v: Vessel) =>
  v === 'motor' ? 1.91 : v === 'longtail' ? 1.18 : v === 'jukung' ? 0.64 : 1.78;
const taper = (v: Vessel) => (localBoat(v) ? 2.84 : v === 'motor' ? 1.98 : 2.42);
const contactCount = 3;

/** Project the local waterline into the displaced water fragment. The
 * contact band belongs to the water, so no extra coplanar foam mesh. */
export const hullContact = /* glsl */ `
uniform int uHullCount;
uniform vec4 uHullFrame[${contactCount}];
uniform vec2 uHullShape[${contactCount}];
vec3 applyHullContact(vec3 rgb,vec2 p,float first,float second) {
  for(int i=0;i<${contactCount};i++){
    if(i>=uHullCount)break;
    vec4 frame=uHullFrame[i];
    vec2 delta=p-frame.xy;
    float z=dot(delta,frame.zw);
    if(abs(z)>6.6)continue;
    float x=abs(dot(delta,vec2(frame.w,-frame.z)));
    if(x>3.1)continue;
    float t=clamp((z+5.09)/10.44,0.,1.);
    vec2 shape=uHullShape[i];
    float width=.87*shape.x*pow(sin(.014+shape.y*pow(t,.886)),.81);
    float d=max(x-width,abs(z-.13)-5.22);
    float nearby=1.-smoothstep(61.,87.,length(cameraPosition.xz-frame.xy));
    float shadow=nearby*(1.-smoothstep(-.4,.85,d));
    rgb*=1.-shadow*vec3(.46,.35,.29);
    float seam=1.-smoothstep(.0,.21,abs(d-.11-.13*first));
    float bubbles=smoothstep(-.07,.26,first+second*.53);
    rgb=mix(rgb,vec3(.78,.89,.86)*lightColor(),nearby*.72*seam*bubbles*smoothstep(.04,.69,uH));
  }
  return rgb;
}`;

/** Bow to -z, keel below local y=0. Hull stations use a common normalised
 * length. Scale to the vessel's actual dimensions at instantiation. */
function hull(kind: Vessel) {
  const local = localBoat(kind),
    motor = kind === 'motor',
    sailing = kind === 'sloop' || kind === 'cutter';
  const vertices: number[] = [],
    colors: number[] = [],
    indices: number[] = [],
    codes: number[] = [],
    camber: number[] = [];
  const base = new THREE.Color();
  function point(p: Vector, tint: number, finish = 0) {
    base.setHex(tint).convertLinearToSRGB();
    colors.push(base.r, base.g, base.b);
    vertices.push(p.x, p.y, p.z);
    codes.push(finish);
    camber.push(0);
    return codes.length - 1;
  }
  function quad(a: Vector, b: Vector, c: Vector, d: Vector, tint: number, finish = 0) {
    const i = point(a, tint, finish);
    point(b, tint, finish);
    point(c, tint, finish);
    point(d, tint, finish);
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  function add(part: THREE.BufferGeometry, tint: number, finish = 0) {
    const start = codes.length;
    const pos = part.attributes.position;
    const tmp = new V();
    for (let i = 0; i < pos.count; i++) point(tmp.fromBufferAttribute(pos, i), tint, finish);
    const idx = part.index;
    for (let i = 0; i < (idx?.count ?? pos.count); i++) indices.push(start + (idx ? idx.getX(i) : i));
    part.dispose();
  }
  const box = (x: number, y: number, z: number, w: number, h: number, l: number, tint: number, finish = 0) =>
    add(new THREE.BoxGeometry(w, h, l).translate(x, y, z), tint, finish);
  const rope = (a: Vector, b: Vector, r = 0.013, tint = steel) =>
    add(radialBranch(a, b, r, r, r > 0.05 ? 9 : 5), tint, 2);
  const beam = (t: number) => halfBeam(kind) * Math.sin(0.014 + taper(kind) * Math.pow(t, 0.886)) ** 0.81;
  const sheer = (t: number) =>
    local
      ? 0.57 + 0.86 * (1 - t) ** 4 + 0.23 * t ** 5
      : motor
        ? 1.09 + 0.44 * (1 - t) ** 3
        : 0.96 + 0.34 * (1 - t) ** 4 + 0.076 * t ** 6;
  const deck = (t: number, side: number) => new V(beam(t) * side, sheer(t), t * 11.1 - 5.62);
  const rail = (t: number, side: number) => deck(t, side * 0.974).add(new V(0, 0.61, 0));
  const paint = local ? 0x854227 : kind === 'cutter' ? 0x25516a : kind === 'moored' ? 0xb3caca : hullWhite;
  const canvas = local ? 0x16737b : kind === 'cutter' ? 0xb84d2d : 0x1e4663;
  const bands = [
    [-1.21, 0.17],
    [-0.65, 0.61],
    [-0.11, 0.82],
    [0.075, 0.884],
    [0.164, 0.895],
    [0.71, 0.986],
    [0.765, 0.992],
    [1, 1],
  ];
  function edge(t: number, side: number, j: number) {
    const [y, ratio] = bands[j];
    const above = y > 0 ? y * sheer(t) : y * (0.72 + 0.28 * Math.sin(t * Math.PI)) * (local ? 0.54 : 1);
    return new V(side * beam(t) * ratio, above, 11.1 * t - 5.62 + Math.max(0, 1 - y) * 0.57 * (1 - t * 1.24));
  }
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 42; i++) {
      const a = i / 42,
        b = (i + 1) / 42;
      for (let j = 1; j < bands.length; j++) {
        const stripe = local ? (j === 4 ? 0xf9b135 : 0x66cbc6) : kind === 'cutter' ? 0xeed6aa : 0x274967;
        quad(
          edge(a, sign, j - 1),
          edge(a, sign, j),
          edge(b, sign, j),
          edge(b, sign, j - 1),
          j <= 3 ? navy : j === 4 || j === 6 ? stripe : paint,
        );
      }
      if (local) {
        const low = (t: number, x: number) =>
          new V(beam(t) * x * 0.81, 0.18, deck(t, x).z + 0.57 * (1 - 0.18 / sheer(t)) * (1 - 1.24 * t));
        quad(low(a, 0), low(b, 0), low(b, sign), low(a, sign), teak, 1);
        quad(low(a, sign), low(b, sign), deck(b, sign), deck(a, sign), 0x6a381e);
      } else quad(deck(a, 0), deck(b, 0), deck(b, sign), deck(a, sign), teak, 1);
      rope(deck(a, sign), deck(b, sign), local ? 0.054 : 0.029, local ? 0x562b16 : hullWhite);
    }
    if (local) continue;
    for (let i = 0; i <= 11; i++) {
      const t = i / 11,
        top = rail(t, sign);
      rope(deck(t, sign * 0.974), top, 0.019);
      if (!i) continue;
      const prev = rail((i - 1) / 11, sign);
      rope(prev, top, 0.009);
      rope(prev.clone().add(new V(0, -0.275, 0)), top.clone().add(new V(0, -0.275, 0)), 0.007);
    }
    if (motor) continue;
    // Tapered cabin sides, opening portholes and cockpit benches.
    for (let i = 0; i < 5; i++) {
      const at = (t: number, h: number) =>
        new V(sign * (0.69 + 0.55 * Math.sin(t * 2.35) - 0.16 * h), 0.91 + h * 0.78, -2.61 + t * 4.78);
      const a = i / 5,
        b = (i + 1) / 5;
      quad(at(a, 0), at(b, 0), at(b, 1), at(a, 1), hullWhite);
      quad(at(a, 1), at(b, 1), new V(0, 1.8, at(b, 1).z), new V(0, 1.8, at(a, 1).z), hullWhite);
      const port = (t: number, h: number) => at(t, h).add(new V(sign * 0.054, 0, 0));
      quad(
        port(a + 0.018, 0.46),
        port(b - 0.018, 0.46),
        port(b - 0.018, 0.81),
        port(a + 0.018, 0.81),
        windowGlass,
        3,
      );
    }
    box(0.94 * sign, 1.11, 3.54, 0.48, 0.33, 2.52, hullWhite);
    box(0.94 * sign, 1.33, 3.54, 0.46, 0.12, 2.46, canvas);
    for (const z of [2.26, 4.52]) {
      rope(new V(0.99 * sign, 1.21, z), new V(1.09 * sign, 2.56, z - 0.32), 0.025);
    }
    for (const t of [0.38, 0.67]) {
      const hook = rail(t, sign);
      const end = deck(t, sign * 1.08).add(new V(0, -0.29, 0));
      rope(hook, end, 0.01, navy);
      add(
        new THREE.SphereGeometry(1, 10, 7).scale(0.101, 0.292, 0.101).translate(end.x, end.y - 0.151, end.z),
        hullWhite,
      );
    }
  }
  for (const t of [0, 1])
    for (let j = 1; j < bands.length; j++) {
      quad(edge(t, -1, j - 1), edge(t, 1, j - 1), edge(t, 1, j), edge(t, -1, j), j <= 3 ? navy : paint);
    }
  if (local) buildFerry();
  else if (motor) buildCruiser();
  else buildSloop();
  function buildSloop() {
    rope(rail(1, 1), rail(1, -1));
    box(0, 1.31, -2.6, 1.26, 0.78, 0.09, hullWhite);
    box(0, 1.46, -2.66, 1.06, 0.24, 0.055, windowGlass, 3);
    box(0, 1.31, 2.16, 1.92, 0.78, 0.13, hullWhite);
    box(0, 1.37, 2.25, 0.84, 0.83, 0.09, teak, 1);
    box(0, 1.81, -1.84, 0.72, 0.098, 0.84, windowGlass, 3);
    box(0, 1.756, 0.92, 0.72, 0.12, 0.89, windowGlass, 3);
    box(0, 2.59, 3.08, 2.4, 0.11, 2.46, canvas);
    // Wheel, stern ladder and ring buoy on the aft guardrail.
    box(0, 1.31, 3.92, 0.17, 0.67, 0.2, steel, 2);
    const wheel = new V(0, 1.66, 4.04);
    add(new THREE.TorusGeometry(0.36, 0.018, 6, 26).translate(wheel.x, wheel.y, wheel.z), steel, 2);
    for (let i = 0; i < 6; i++)
      rope(
        wheel,
        new V(0.36 * Math.sin((i * Math.PI) / 3), 1.66 + 0.36 * Math.cos((i * Math.PI) / 3), 4.04),
        0.01,
      );
    for (const x of [-0.24, 0.24]) {
      rope(new V(x, 1.01, 5.38), new V(x, 1.15, 5.38), 0.023);
      rope(new V(x, 1.15, 5.38), new V(x, 1.15, 5.76), 0.023);
      rope(new V(x, 1.15, 5.76), new V(x, -0.09, 5.76), 0.023);
    }
    for (const y of [0.22, 0.49, 0.76, 1.03]) rope(new V(-0.24, y, 5.76), new V(0.24, y, 5.76), 0.023);
    for (let i = 0; i < 8; i++) {
      add(
        new THREE.TorusGeometry(0.281, 0.059, 8, 7, Math.PI * 0.25)
          .rotateZ(i * Math.PI * 0.25)
          .translate(0.79, 1.39, 5.54),
        i % 2 === 0 ? 0xe3662d : hullWhite,
      );
    }
    const mast = new V(0, 13.21, -0.57),
      gooseneck = new V(0, 3.08, -0.57);
    const side = kind === 'cutter' ? -1 : 1;
    const boom = new V(sailing ? 1.28 * side : 0, 3.22, 3.87);
    rope(new V(0, 1.02, -0.57), mast, 0.084, hullWhite);
    rope(gooseneck, boom, 0.072, steel);
    const bow = deck(0.016, 0);
    rope(mast, bow, 0.017);
    rope(mast, deck(0.995, 0), 0.012);
    // Lead the mainsheet down outside the sprayhood, clear of the helm.
    rope(boom, deck(0.978, 0.31 * side), 0.018);
    if (!sailing) rope(boom, mast, 0.008);
    for (const sign of [-1, 1]) {
      const spreader = new V(sign * 1.38, 7.36, -0.44);
      const chain = deck(0.51, sign * 0.96);
      rope(new V(0, 7.36, -0.57), spreader, 0.033);
      rope(mast, spreader, 0.011);
      rope(spreader, chain, 0.012);
      rope(new V(0, 7.36, -0.57), chain, 0.012);
    }
    if (sailing) {
      // Curved cloth panels, narrowing to the sail head.
      for (const jib of [false, true]) {
        const lower = jib ? bow : gooseneck,
          clew = jib ? new V(1.47 * side, 2.16, -1.22) : boom;
        const fullness = (h: number, r: number) =>
          side *
          (jib ? 0.82 : 1.09) *
          (1 - 0.52 * r) *
          Math.sin(r * Math.PI) *
          Math.pow(1 - h, 0.8) *
          (jib ? 1 : Math.min(1, h * 5));
        const sheet = (h: number, r: number) => {
          const p = lower.clone().lerp(clew, r).lerp(mast, h);
          // Fullness peaks just aft of the luff. Pin every edge to the rig.
          p.x += fullness(h, r);
          p.z += Math.sin(Math.PI * h) * r * (jib ? 0.15 : 0.31);
          return p;
        };
        for (let j = 0; j < 24; j++)
          for (let i = 0; i < 16; i++) {
            const a = i / 16,
              b = (i + 1) / 16,
              c = j / 24,
              d = (j + 1) / 24;
            const stripe = j === 0 || j === 18 || j === 19 || i === 15;
            quad(
              sheet(c, a),
              sheet(c, b),
              sheet(d, b),
              sheet(d, a),
              stripe ? canvas : j === 17 ? 0xe6a45e : j % 4 === 0 ? 0xf3efe4 : 0xfffdf5,
              4,
            );
            const k = camber.length - 4;
            camber[k] = fullness(c, a);
            camber[k + 1] = fullness(c, b);
            camber[k + 2] = fullness(d, b);
            camber[k + 3] = fullness(d, a);
          }
        if (jib) rope(clew, deck(0.62, 0.85 * side), 0.012, navy);
      }
    } else {
      // Furled sail inside the boom cover and a rolled headsail.
      rope(gooseneck.clone().add(new V(0, 0.16, 0)), boom.clone().add(new V(0, 0.16, 0)), 0.162, canvas);
      rope(mast, bow, 0.039, 0xdddfdc);
    }
  }
  function buildCruiser() {
    // Raked wraparound windshield, continuous pilothouse and cantilevered
    // flybridge. Each tier shares the same perimeter at its joint.
    const rim = (y: number, w: number, bow: number, stern: number) => [
      new V(-w, y, stern),
      new V(-w, y, bow + 1.53),
      new V(-0.79 * w, y, bow + 0.44),
      new V(-0.48 * w, y, bow),
      new V(0.48 * w, y, bow),
      new V(0.79 * w, y, bow + 0.44),
      new V(w, y, bow + 1.53),
      new V(w, y, stern),
    ];
    const tier = (a: Vector[], b: Vector[], tint: number, finish = 0) => {
      for (let j = 0; j < a.length; j++) {
        const k = (j + 1) % a.length;
        quad(a[j], a[k], b[k], b[j], tint, finish);
        if (finish === 3) rope(a[j], b[j], 0.041, navy);
      }
    };
    const top = (r: Vector[], tint: number) => {
      for (let j = 1; j < r.length / 2; j++) quad(r[j - 1], r[j], r[r.length - 1 - j], r[r.length - j], tint);
    };
    const base = rim(1.02, 1.56, -3.39, 3.54),
      sill = rim(1.55, 1.5, -2.62, 3.48);
    const brow = rim(2.46, 1.39, -1.47, 3.26),
      awning = rim(2.45, 1.56, -1.56, 4.76);
    const roof = rim(2.61, 1.48, -1.37, 4.67);
    tier(base, sill, hullWhite);
    tier(sill, brow, windowGlass, 3);
    top(awning, 0xd5d3c7);
    tier(awning, roof, hullWhite);
    top(roof, hullWhite);
    tier(rim(2.6, 1.26, -1.2, 3.56), rim(2.94, 1.19, -0.78, 3.38), hullWhite);
    tier(rim(2.94, 1.19, -0.78, 3.38), rim(3.21, 1.12, -0.46, 3.11), 0x466575, 3);
    const cover = rim(3.94, 1.22, -0.31, 2.77),
      cap = rim(4.09, 1.17, -0.27, 2.72);
    top(cover, navy);
    tier(cover, cap, hullWhite);
    top(cap, hullWhite);
    for (const side of [-1, 1]) {
      for (const z of [-0.7, 1.3, 2.86]) {
        rope(new V(side * 1.52, 1.53, z), new V(side * 1.4, 2.46, z + 0.29), 0.058, hullWhite);
      }
      rope(new V(1.43 * side, 1.09, 4.56), new V(1.41 * side, 2.47, 4.27), 0.06, steel);
      rope(new V(0.64 * side, 1.52, 3.48), new V(0.64 * side, 2.46, 3.27), 0.037, hullWhite);
      for (const z of [0.06, 2.07]) {
        rope(new V(side * 0.95, 2.64, z), new V(side * 0.89, 3.99, z + 0.37), 0.066, steel);
      }
      box(1.22 * side, 1.24, 4.39, 0.51, 0.31, 1.49, hullWhite);
      box(1.41 * side, 1.54, 4.39, 0.12, 0.34, 1.49, 0xddd2bb);
      for (const z of [3.91, 4.39, 4.87]) box(1.19 * side, 1.43, z, 0.44, 0.103, 0.461, 0xe9e1d5);
      box(0.5 * side, 3.02, 1.04, 0.57, 0.13, 0.56, 0xeee7d4);
      box(0.5 * side, 3.23, 1.29, 0.57, 0.49, 0.125, 0xc0ad8e);
      box(0.5 * side, 2.82, 1.04, 0.17, 0.4, 0.15, steel, 2);
      for (const t of [0.38, 0.46, 0.54, 0.62, 0.7]) {
        const a = edge(t, side, 5);
        const along = edge(t + 0.017, side, 5).sub(a);
        const port = (r: number, tint: number, offset: number, finish: number) =>
          add(
            new THREE.CylinderGeometry(r, r, 0.017, 16)
              .rotateZ(Math.PI / 2)
              .scale(1, 1, 1.65)
              .rotateY(Math.atan2(along.x, along.z))
              .translate(a.x + side * offset, 0.57, a.z),
            tint,
            finish,
          );
        port(0.129, steel, 0.016, 2);
        port(0.099, windowGlass, 0.03, 3);
      }
      rope(new V(0.91 * side, 1.11, 4.95), new V(0.91 * side, 0.41, 5.86), 0.032);
    }
    for (let i = 0; i < 4; i++) box(0, 1.08 - i * 0.2, 5.14 + i * 0.2, 1.49, 0.18, 0.23, teak, 1);
    box(0, 0.27, 5.83, 3.01, 0.22, 0.85, hullWhite);
    box(0, 0.4, 5.83, 2.89, 0.051, 0.77, teak, 1);
    for (let i = -1; i <= 1; i++) box(0.48 * i, 1.3, -3.65, 0.462, 0.21, 1.29, 0xf6e8d0);
    for (const x of [-0.46, 0.46]) {
      add(new THREE.SphereGeometry(0.21, 12, 8).translate(x, 4.21, 1.67), hullWhite);
      rope(new V(x, 4.08, 2.09), new V(x, 5.26, 2.37), 0.021);
    }
    rope(new V(0, 4.02, 1.3), new V(0, 4.69, 1.63), 0.081);
    box(0, 4.69, 1.63, 1.19, 0.137, 0.24, hullWhite);
  }
  function buildFerry() {
    const bali = kind === 'jukung';
    const stem = deck(0, 0),
      tip = new V(0, bali ? 1.84 : 2.17, bali ? -5.93 : -6.11);
    rope(stem.clone().add(new V(0, -0.36, 0.16)), tip, 0.091, 0x623620);
    for (let i = 0; i < 4; i++) {
      const tie = stem.clone().lerp(tip, 0.45 + i * 0.085);
      const tint = [0xec992f, 0xee5036, 0xfce79b, 0x21a58b][i];
      add(new THREE.SphereGeometry(0.135, 10, 6).translate(tie.x, tie.y, tie.z), tint);
      const end = tie.clone().add(new V(0.13 * i - 0.21, -0.51 + i * 0.05, 0.32));
      quad(tie, tie.clone().add(new V(0.12, 0, 0)), end.clone().add(new V(0.084, 0, 0)), end, tint, 4);
    }
    for (let i = 0; i < 6; i++) {
      const t = 0.28 + i * 0.097;
      box(0, 0.52, deck(t, 0).z, beam(t) * 1.95, 0.091, 0.37, 0xad6e3f, 1);
    }
    for (const side of [-1, 1]) {
      if (bali) {
        const floatX = side * 2.13;
        rope(new V(floatX, 0.045, -3.3), new V(floatX, 0.045, 3.3), 0.12, hullWhite);
        for (const z of [-1.97, 1.97]) {
          const end = new V(floatX, 0.87, z);
          rope(new V(0, 0.49, z), end, 0.063, teak);
          rope(end, new V(floatX, 0.03, z), 0.063, teak);
        }
      }
      const half = bali ? 0.76 : 1.04;
      for (const t of [0.27, 0.52, 0.77]) {
        const corner = new V(side * half, 2.11, deck(t, 0).z);
        rope(deck(t, side * 0.92), corner, 0.029, steel);
        rope(corner, new V(0, 2.33, corner.z), 0.03, steel);
      }
      for (let i = 0; i < 5; i++) {
        const cloth = (a: number, z: number) => new V(side * half * a, 2.33 - 0.22 * a * a, z);
        quad(
          cloth(i / 5, -2.91),
          cloth(i / 5, 3.08),
          cloth((i + 1) / 5, 3.08),
          cloth((i + 1) / 5, -2.91),
          bali ? hullWhite : canvas,
          4,
        );
      }
      box(side * half, 2.02, 0.08, 0.019, 0.19, 5.99, bali ? canvas : 0xe89534);
    }
    box(0, 0.68, 4.61, 0.39, 0.91, 0.41, navy);
    box(0, 1.24, 4.61, 0.57, 0.45, 0.72, 0x454947, 2);
    if (!bali) {
      box(0, 1.498, 4.57, 0.57, 0.083, 0.68, 0x9d3e2d);
      for (const sign of [-1, 1]) {
        for (let i = 0; i < 4; i++) box(sign * 0.29, 1.23, 4.34 + i * 0.146, 0.07, 0.33, 0.057, steel, 2);
        rope(new V(sign * 0.22, 1.25, 4.81), new V(sign * 0.3, 1.71, 4.94), 0.056, 0x444442);
      }
      rope(new V(0, 1.31, 4.61), new V(0.48, -0.41, 8.52), 0.048, steel);
      rope(new V(0, 1.34, 4.47), new V(-0.51, 1.59, 3.41), 0.042, navy);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.setAttribute('aPaint', new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute('aFinish', new THREE.Float32BufferAttribute(codes, 1));
  g.setAttribute('aCamber', new THREE.Float32BufferAttribute(camber, 1));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

export class Yachts {
  readonly group = new THREE.Group();
  private boats: {
    mesh: THREE.Mesh;
    x: number;
    z: number;
    yaw: number;
    scale: number;
    phase: number;
    kind: Vessel;
  }[] = [];
  private frames = Array.from({ length: contactCount }, () => new THREE.Vector4());
  private shapes = Array.from({ length: contactCount }, () => new THREE.Vector2());
  constructor(
    private coast: Coast,
    private u: Uniforms,
  ) {
    u.uHullCount = { value: 0 };
    u.uHullFrame = { value: this.frames };
    u.uHullShape = { value: this.shapes };
    const random = createRng(190967 + Math.floor(coast.beach.lat * 1123));
    const material = new THREE.ShaderMaterial({
      uniforms: u,
      side: THREE.DoubleSide,
      vertexShader: `
      attribute vec3 aPaint;
      attribute float aFinish,aCamber;
      uniform float uWind,uTime;
      varying vec3 vWorld,vN,vPaint,vLocal;
      varying float vFinish;
      void main(){
        vec3 p=position;
        // Gusts tension the belly of each panel, keeping the rig fixed.
        if(abs(aCamber)>.0001){
          float gust=.083*sin(1.3*uTime-.51*p.y)+.018*sin(4.63*uTime+2.6*p.z-.72*p.y);
          p.x+=aCamber*(mix(-.86,.08,smoothstep(.0,.54,uWind))+gust);
        }
        vWorld=(modelMatrix*vec4(p,1.)).xyz;
        vN=normalize(mat3(modelMatrix)*normal);
        vPaint=aPaint;vLocal=position;vFinish=aFinish;
        gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
      }`,
      fragmentShader: `${shared}
        ${shadows}
        uniform float uImmersionPass;
        varying vec3 vWorld,vN,vPaint,vLocal;
        varying float vFinish;
        void main(){
          if(uImmersionPass<-.5&&vWorld.y<uTide-.025)discard;
          vec3 n=normalize(vN),v=normalize(cameraPosition-vWorld);
          n=faceforward(n,-v,n);
          vec3 color=vPaint;
          float d=length(cameraPosition-vWorld);
          if(abs(vFinish-1.)<.1){
            float seam=abs(fract(vLocal.x*9.)-.5);
            color*=1.-.33*(1.-smoothstep(.0,.026+fwidth(vLocal.x),seam))*(1.-smoothstep(8.,30.,d));
          }
          if(color.r>color.b*1.48&&vFinish<1.5){
            float grain=noise(vec2(31.*(vLocal.y+vLocal.x),1.47*vLocal.z));
            color*=.85+.22*grain;
          }
          if(abs(vFinish-3.)<.1)color=mix(color,skyColor(),.43*sat(.31+reflect(-v,n).y));
          bool fabric=vFinish>3.5;
          float gloss=pow(sat(dot(normalize(v+uSun),n)),52.)*(fabric?.018:vFinish>1.5?.44:.139);
          float facing=max(.0,dot(n,uSun));
          float shadow=visibility(vWorld+n*.049);
          if(fabric){
            float seam=abs(fract(.89*vLocal.y+.064*vLocal.z)-.5);
            float aa=fwidth(vLocal.y);
            color*=1.-.12*(1.-smoothstep(.0,.016+aa,seam))*(1.-smoothstep(.0,.078,aa));
            facing+=.73*max(.0,dot(-n,uSun));
          }
          color*=.58+.14*n.y+.06*shadow+.43*facing*mix(.36,1.,shadow);
          color+=gloss*clearSun()*shadow;
          color*=.69+.31*smoothstep(-.21,.36,vWorld.y-uTide);
          color*=lightColor()*cloudTransmission(vWorld);
          gl_FragColor=vec4(skyPass(atmosphere(color,d),vWorld),1.);
        }`,
    });
    // Keep an open approach between craft. Reject shallow banks and land
    // at both ends of a hull before placing it in the local anchorage.
    const bay = coast.beach.id === 'nai-harn';
    const anchors = [
      [-21, -238, -1.27, 1],
      [31, -272, 1.05, 1.44],
      [-66, -184, 1.21, 0.91],
    ];
    for (let i = 0; i < 22 && this.boats.length < 13; i++) {
      const slot = this.boats.length;
      let kind = vessels[slot % vessels.length];
      if (kind === 'longtail' && coast.beach.region === 'bali') kind = 'jukung';
      const anchor = bay ? anchors[i] : undefined;
      const x = anchor?.[0] ?? random() * 1120 - 560,
        z = anchor?.[1] ?? -173 - random() * 560;
      const yaw = anchor?.[2] ?? (random() - 0.5) * Math.PI;
      const scale =
        anchor?.[3] ?? (kind === 'motor' ? 1.26 : localBoat(kind) ? 0.68 : 0.79) + random() * 0.37;
      if (
        coast.sample(x, z) < 113 ||
        coast.groundAt(x, z) > -3.85 ||
        this.boats.some((b) => Math.hypot(b.x - x, b.z - z) < (anchor ? 50 : 103))
      )
        continue;
      const dx = Math.sin(yaw) * 6 * scale,
        dz = Math.cos(yaw) * 6 * scale;
      if (Math.max(coast.groundAt(x + dx, z + dz), coast.groundAt(x - dx, z - dz)) > -3.85) continue;
      const geometry = geometryAsset('fleet-' + kind, () => hull(kind));
      const mesh = new THREE.Mesh(geometry, material);
      mesh.scale.setScalar(scale);
      this.boats.push({ mesh, x, z, scale, yaw, kind, phase: random() * 6.28 });
      this.group.add(mesh);
    }
  }
  update(train: WaveTrain, time: number) {
    this.u.uHullCount.value = 0;
    this.group.visible = train.height < 3.8;
    if (!this.group.visible) return;
    const clock = this.u.uClock.value;
    const eye = this.u.uAnchor.value as THREE.Vector2;
    const secondary = Math.min(train.height * 0.105, this.u.uSecondary.value * 0.26 + 0.022 * train.height);
    const at = (x: number, z: number) => {
      const d = this.coast.sample(x, z);
      const offshore = smooth(410, 950, d);
      const s =
        (d + clamp(-z - d, -90, 90) * smooth(80, 415, d)) * (1 - offshore) - z * offshore - train.line;
      return (
        surfaceDisplacement(train, time, clock + arrivalOffset(train, z, d), x, s) +
        secondary * Math.cos(train.at(s) * 1.36 + x * this.u.uSecAngle.value + this.u.uShortPhase.value)
      );
    };
    let active = 0;
    for (const { mesh, x, z, yaw, phase, scale, kind } of this.boats) {
      const theta = yaw + 0.087 * Math.sin(0.142 * time + phase);
      const c = Math.cos(theta),
        s = Math.sin(theta);
      const width = halfBeam(kind);
      if (active < contactCount && (x - eye.x) ** 2 + (z - eye.y) ** 2 < 88 ** 2) {
        this.frames[active].set(x, z, s / scale, c / scale);
        this.shapes[active].set(width, taper(kind));
        active++;
      }
      const bow = at(x - 4.1 * s * scale, z - 4.1 * c * scale),
        stern = at(x + 4.1 * s * scale, z + 4.1 * c * scale);
      const arm = 0.88 * width * scale;
      const port = at(x - arm * c, z + arm * s),
        starboard = at(x + arm * c, z - arm * s);
      const pitch = clamp(Math.atan2(bow - stern, 8.2 * scale), -0.19, 0.19);
      const roll = clamp(Math.atan2(starboard - port, 2 * arm), -0.23, 0.23);
      mesh.rotation.set(pitch, theta, roll, 'YXZ');
      mesh.position.set(x, train.tide + 0.184 * (bow + stern + port + starboard) + 0.264 * at(x, z), z);
    }
    this.u.uHullCount.value = active;
  }
}
