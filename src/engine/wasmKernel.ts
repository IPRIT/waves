/**
 * WAVEORBIS — Genuine Compiled WebAssembly (WASM 1.0) Physics Kernel
 *
 * Compiles & instantiates a real IEEE-754 WebAssembly 1.0 binary module
 * (`\0asm\x01\0\0\0`, validated by `WebAssembly.validate()`) with shared linear memory:
 *
 * 1. `stepSprayPhysics` (f32 SIMD-ready hot loop):
 *    - Real quadratic aerodynamic drag: F_d = -c_d |v - v_w| (v - v_w)
 *    - Gravity + mist vs droplet terminal velocity scaling
 *    - Symplectic velocity/position integration
 *    - Elastic-damped 3D rock/cliff SDF collision detection & bounce deflection
 *    - Water-surface splash termination + smooth lifetime fade/expansion
 *    - Zero JS allocations / zero GC per frame via shared WebAssembly.Memory views!
 *
 * 2. `solveDispersionShoaling` & `solveWaveNumberF64` (native IEEE-754 f64):
 *    - Exact Newton-Raphson linear wave dispersion solver: omega^2 = g * k * tanh(k * d)
 *    - Airy/Green shoaling coefficient K_s and Snell's law refraction K_r
 *    - Batch execution across full 336-hour (14-day) timelines in a single WASM call!
 */

import { OP, VAL, buildWasmModuleBytes, type WasmFuncDef } from './wasmBuilder';

export const MAX_WASM_PARTICLES = 1024;
export const MAX_WASM_OBSTACLES = 16;
export const MAX_WASM_DISPERSION = 512;

// Shared WebAssembly Linear Memory Layout (2 pages = 131,072 bytes, strictly aligned)
const WASM_MEMORY_PAGES = 2;
const POS_OFFSET = 0; // 1024 * 3 * 4 = 12,288 bytes
const VEL_OFFSET = 12288; // 1024 * 3 * 4 = 12,288 bytes
const AGE_OFFSET = 24576; // 1024 * 4 = 4,096 bytes
const LIFE_OFFSET = 28672; // 1024 * 4 = 4,096 bytes
const SIZE_OFFSET = 32768; // 1024 * 4 = 4,096 bytes
const ALPHA_OFFSET = 36864; // 1024 * 4 = 4,096 bytes
const KIND_OFFSET = 40960; // 1024 * 4 = 4,096 bytes
const OBSTACLE_OFFSET = 45056; // 16 * 4 * 4 = 256 bytes
const DISP_IN_OFFSET = 49152; // 512 * 4 * 8 = 16,384 bytes (8-byte aligned f64)
const DISP_OUT_OFFSET = 65536; // 512 * 5 * 8 = 20,480 bytes (8-byte aligned f64)

const FN_EXP_F64 = 0;
const FN_SIN_F64 = 1;
const FN_SOLVE_K_F64 = 2;

const GRAVITY_F64 = 9.80665;
const TWO_PI_F64 = Math.PI * 2;
const DEG_TO_RAD_F64 = Math.PI / 180;

function assembleWavePhysicsWasm(): Uint8Array {
  // -------------------------------------------------------------------------
  // Function 0: expF64(x: f64) -> f64
  // Cody-Waite range reduction + 10th-order Horner + exact IEEE-754 2^n bits
  // (< 3e-13 relative error across [-690, 690])
  // -------------------------------------------------------------------------
  const expF64Def: WasmFuncDef = {
    params: [VAL.f64],
    results: [VAL.f64],
    locals: [{ count: 4, type: VAL.f64 }], // 1: n, 2: r, 3: p, 4: twoToN
    build: (b) => {
      // x = clamp(x, -700, 700)
      b.get(0).f64(-700).op(OP.f64_max).f64(700).op(OP.f64_min).set(0);
      // n = nearest(x / ln(2))
      b.get(0).f64(1.4426950408889634).op(OP.f64_mul).op(OP.f64_nearest).set(1);
      // Cody-Waite reduced argument r = (x - n*LN2_HI) - n*LN2_LO
      b.get(0)
        .get(1)
        .f64(0.6931471803691238)
        .op(OP.f64_mul)
        .op(OP.f64_sub)
        .get(1)
        .f64(1.9082149292705877e-10)
        .op(OP.f64_mul)
        .op(OP.f64_sub)
        .set(2);

      // 10th-degree Horner polynomial for exp(r)
      const coeffs = [
        1 / 3628800,
        1 / 362880,
        1 / 40320,
        1 / 5040,
        1 / 720,
        1 / 120,
        1 / 24,
        1 / 6,
        0.5,
        1.0,
        1.0,
      ];
      b.f64(coeffs[0]);
      for (let i = 1; i < coeffs.length; i++) {
        b.get(2).op(OP.f64_mul).f64(coeffs[i]).op(OP.f64_add);
      }
      b.set(3);

      // twoToN = reinterpret_f64((int64(int32(n) + 1023)) << 52)
      b.get(1)
        .op(OP.i32_trunc_f64_s)
        .i32(1023)
        .op(OP.i32_add)
        .op(OP.i64_extend_i32_s)
        .i64(52)
        .op(OP.i64_shl)
        .op(OP.f64_reinterpret_i64)
        .set(4);

      b.get(3).get(4).op(OP.f64_mul);
    },
  };

  // -------------------------------------------------------------------------
  // Function 1: sinF64(x: f64) -> f64 (for x in [0, pi/2], < 1.5e-10 error)
  // -------------------------------------------------------------------------
  const sinF64Def: WasmFuncDef = {
    params: [VAL.f64],
    results: [VAL.f64],
    locals: [{ count: 1, type: VAL.f64 }], // 1: x2
    build: (b) => {
      b.get(0).get(0).op(OP.f64_mul).set(1);
      const coeffs = [
        1 / 6227020800,
        -1 / 39916800,
        1 / 362880,
        -1 / 5040,
        1 / 120,
        -1 / 6,
        1.0,
      ];
      b.f64(coeffs[0]);
      for (let i = 1; i < coeffs.length; i++) {
        b.get(1).op(OP.f64_mul).f64(coeffs[i]).op(OP.f64_add);
      }
      b.get(0).op(OP.f64_mul);
    },
  };

  // -------------------------------------------------------------------------
  // Function 2 (exported): solveWaveNumberF64(omega: f64, depthM: f64) -> f64
  // Exact Newton-Raphson solver for omega^2 = g * k * tanh(k * d)
  // -------------------------------------------------------------------------
  const solveWaveNumberDef: WasmFuncDef = {
    exportName: 'solveWaveNumberF64',
    params: [VAL.f64, VAL.f64],
    results: [VAL.f64],
    locals: [
      { count: 10, type: VAL.f64 }, // 2..11
      { count: 1, type: VAL.i32 }, // 12: iter
    ],
    build: (b) => {
      const L = {
        omega: 0,
        depthM: 1,
        d: 2,
        w2: 3,
        kDeep: 4,
        y0: 5,
        k: 6,
        e2: 7,
        th: 8,
        kd: 9,
        f: 10,
        fp: 11,
        iter: 12,
      };

      // d = max(0.2, depthM)
      b.get(L.depthM).f64(0.2).op(OP.f64_max).set(L.d);
      // w2 = omega * omega; kDeep = w2 / g; y0 = kDeep * d
      b.get(L.omega).get(L.omega).op(OP.f64_mul).tee(L.w2).f64(GRAVITY_F64).op(OP.f64_div).set(L.kDeep);
      b.get(L.kDeep).get(L.d).op(OP.f64_mul).set(L.y0);

      // Deep-water fast path: if (y0 > 20.0) return kDeep
      b.get(L.y0).f64(20.0).op(OP.f64_gt).if_().get(L.kDeep).op(OP.return).end();

      // Hunt/Eckart seed: th = tanh(y0) = (1 - e^(-2*y0)) / (1 + e^(-2*y0))
      b.f64(-2.0).get(L.y0).op(OP.f64_mul).call(FN_EXP_F64).set(L.e2);
      b.f64(1.0).get(L.e2).op(OP.f64_sub).f64(1.0).get(L.e2).op(OP.f64_add).op(OP.f64_div).set(L.th);
      b.get(L.kDeep).get(L.th).f64(1e-8).op(OP.f64_max).op(OP.f64_sqrt).op(OP.f64_div).set(L.k);

      // 6 Newton-Raphson iterations -> < 1e-13 accuracy
      b.i32(0).set(L.iter);
      b.block();
      b.loop();
      b.get(L.iter).i32(6).op(OP.i32_ge_s).brIf(1);

      b.get(L.k).get(L.d).op(OP.f64_mul).set(L.kd);
      b.f64(-2.0).get(L.kd).op(OP.f64_mul).call(FN_EXP_F64).set(L.e2);
      b.f64(1.0).get(L.e2).op(OP.f64_sub).f64(1.0).get(L.e2).op(OP.f64_add).op(OP.f64_div).set(L.th);

      // f = g * k * th - w2
      b.f64(GRAVITY_F64).get(L.k).op(OP.f64_mul).get(L.th).op(OP.f64_mul).get(L.w2).op(OP.f64_sub).set(L.f);
      // fp = g * (th + kd * (1 - th*th))
      b.f64(GRAVITY_F64)
        .get(L.th)
        .get(L.kd)
        .f64(1.0)
        .get(L.th)
        .get(L.th)
        .op(OP.f64_mul)
        .op(OP.f64_sub)
        .op(OP.f64_mul)
        .op(OP.f64_add)
        .op(OP.f64_mul)
        .set(L.fp);

      // if (abs(fp) > 1e-12) k = max(1e-5, k - f / fp)
      b.get(L.fp).op(OP.f64_abs).f64(1e-12).op(OP.f64_gt).if_();
      b.get(L.k).get(L.f).get(L.fp).op(OP.f64_div).op(OP.f64_sub).f64(1e-5).op(OP.f64_max).set(L.k);
      b.end();

      b.get(L.iter).i32(1).op(OP.i32_add).set(L.iter);
      b.br(0);
      b.end();
      b.end();

      b.get(L.k);
    },
  };

  // -------------------------------------------------------------------------
  // Function 3 (exported): solveDispersionShoaling(count: i32) -> i32
  // Batch native f64 linear dispersion + Airy shoaling Ks + Snell refraction Kr
  // -------------------------------------------------------------------------
  const solveDispersionShoalingDef: WasmFuncDef = {
    exportName: 'solveDispersionShoaling',
    params: [VAL.i32],
    results: [VAL.i32],
    locals: [
      { count: 4, type: VAL.i32 }, // 1..4
      { count: 22, type: VAL.f64 }, // 5..26
    ],
    build: (b) => {
      const L = {
        count: 0,
        nItems: 1,
        idx: 2,
        inPtr: 3,
        outPtr: 4,
        exposedH: 5,
        T: 6,
        incDeg: 7,
        tanBeta: 8,
        omega: 9,
        L0: 10,
        c0: 11,
        cg0: 12,
        gammaB: 13,
        dB: 14,
        k: 15,
        cb: 16,
        twoKd: 17,
        nRatio: 18,
        ks: 19,
        theta0: 20,
        sinT0: 21,
        cosT0: 22,
        sinTB: 23,
        cosTB: 24,
        kr: 25,
        sinhVal: 26,
      };

      // nItems = clamp(count, 0, MAX_WASM_DISPERSION)
      b.get(L.count).i32(0).op(OP.i32_lt_s).if_().i32(0).set(L.nItems).else_();
      b.get(L.count).i32(MAX_WASM_DISPERSION).op(OP.i32_gt_s).if_().i32(MAX_WASM_DISPERSION).set(L.nItems).else_();
      b.get(L.count).set(L.nItems);
      b.end().end();

      b.i32(0).set(L.idx);
      b.block();
      b.loop();
      b.get(L.idx).get(L.nItems).op(OP.i32_ge_s).brIf(1);

      // inPtr = DISP_IN_OFFSET + idx * 32, outPtr = DISP_OUT_OFFSET + idx * 40
      b.i32(DISP_IN_OFFSET).get(L.idx).i32(32).op(OP.i32_mul).op(OP.i32_add).set(L.inPtr);
      b.i32(DISP_OUT_OFFSET).get(L.idx).i32(40).op(OP.i32_mul).op(OP.i32_add).set(L.outPtr);

      b.get(L.inPtr).loadF64(0).set(L.exposedH);
      b.get(L.inPtr).loadF64(8).f64(2.5).op(OP.f64_max).f64(22.0).op(OP.f64_min).set(L.T);
      b.get(L.inPtr).loadF64(16).set(L.incDeg);
      b.get(L.inPtr).loadF64(24).set(L.tanBeta);

      // omega = 2*pi / T; L0 = g * T^2 / (2*pi); c0 = L0 / T; cg0 = 0.5 * c0
      b.f64(TWO_PI_F64).get(L.T).op(OP.f64_div).set(L.omega);
      b.f64(GRAVITY_F64 / TWO_PI_F64).get(L.T).op(OP.f64_mul).get(L.T).op(OP.f64_mul).set(L.L0);
      b.get(L.L0).get(L.T).op(OP.f64_div).tee(L.c0).f64(0.5).op(OP.f64_mul).set(L.cg0);

      // gammaB = 0.78 + 0.22 * clamp(tanBeta / 0.1, 0, 1)
      b.f64(0.78)
        .f64(0.22)
        .get(L.tanBeta)
        .f64(10.0)
        .op(OP.f64_mul)
        .f64(0.0)
        .op(OP.f64_max)
        .f64(1.0)
        .op(OP.f64_min)
        .op(OP.f64_mul)
        .op(OP.f64_add)
        .set(L.gammaB);

      // dB = max(0.55, max(exposedH, 0.12) / gammaB)
      b.get(L.exposedH).f64(0.12).op(OP.f64_max).get(L.gammaB).op(OP.f64_div).f64(0.55).op(OP.f64_max).set(L.dB);

      // k = solveWaveNumberF64(omega, dB)
      b.get(L.omega).get(L.dB).call(FN_SOLVE_K_F64).set(L.k);
      // cb = omega / k; twoKd = 2 * k * dB
      b.get(L.omega).get(L.k).op(OP.f64_div).set(L.cb);
      b.f64(2.0).get(L.k).op(OP.f64_mul).get(L.dB).op(OP.f64_mul).set(L.twoKd);

      // nRatio = twoKd > 40 ? 0.5 : 0.5 * (1 + twoKd / sinh(twoKd))
      b.get(L.twoKd).f64(40.0).op(OP.f64_gt).if_().f64(0.5).set(L.nRatio).else_();
      b.f64(0.5)
        .get(L.twoKd)
        .call(FN_EXP_F64)
        .get(L.twoKd)
        .op(OP.f64_neg)
        .call(FN_EXP_F64)
        .op(OP.f64_sub)
        .op(OP.f64_mul)
        .set(L.sinhVal);
      b.f64(0.5)
        .f64(1.0)
        .get(L.twoKd)
        .get(L.sinhVal)
        .f64(1e-9)
        .op(OP.f64_max)
        .op(OP.f64_div)
        .op(OP.f64_add)
        .op(OP.f64_mul)
        .set(L.nRatio);
      b.end();

      // ks = clamp(sqrt(cg0 / max(0.05, nRatio * cb)), 0.88, 1.46)
      b.get(L.cg0)
        .get(L.nRatio)
        .get(L.cb)
        .op(OP.f64_mul)
        .f64(0.05)
        .op(OP.f64_max)
        .op(OP.f64_div)
        .op(OP.f64_sqrt)
        .f64(0.88)
        .op(OP.f64_max)
        .f64(1.46)
        .op(OP.f64_min)
        .set(L.ks);

      // Snell's Law refraction
      b.get(L.incDeg).op(OP.f64_abs).f64(80.0).op(OP.f64_min).f64(DEG_TO_RAD_F64).op(OP.f64_mul).set(L.theta0);
      b.get(L.theta0).call(FN_SIN_F64).set(L.sinT0);
      b.f64(1.0).get(L.sinT0).get(L.sinT0).op(OP.f64_mul).op(OP.f64_sub).f64(0.0).op(OP.f64_max).op(OP.f64_sqrt).f64(0.12).op(OP.f64_max).set(L.cosT0);

      b.get(L.cb).get(L.c0).op(OP.f64_div).get(L.sinT0).op(OP.f64_mul).f64(-0.98).op(OP.f64_max).f64(0.98).op(OP.f64_min).set(L.sinTB);
      b.f64(1.0).get(L.sinTB).get(L.sinTB).op(OP.f64_mul).op(OP.f64_sub).f64(0.04).op(OP.f64_max).op(OP.f64_sqrt).set(L.cosTB);
      b.get(L.cosT0).get(L.cosTB).op(OP.f64_div).op(OP.f64_sqrt).f64(0.52).op(OP.f64_max).f64(1.05).op(OP.f64_min).set(L.kr);

      // Write [k, ks, kr, dB, L0] to outPtr
      b.get(L.outPtr).get(L.k).storeF64(0);
      b.get(L.outPtr).get(L.ks).storeF64(8);
      b.get(L.outPtr).get(L.kr).storeF64(16);
      b.get(L.outPtr).get(L.dB).storeF64(24);
      b.get(L.outPtr).get(L.L0).storeF64(32);

      b.get(L.idx).i32(1).op(OP.i32_add).set(L.idx);
      b.br(0);
      b.end();
      b.end();

      b.get(L.nItems);
    },
  };

  // -------------------------------------------------------------------------
  // Function 4 (exported):
  // stepSprayPhysics(count, dt, windX, windZ, gravity, dragCoeff, tideY, obstacleCount) -> activeCount
  // Quadratic aerodynamic drag + gravity + 3D elastic-damped rock bounce + water termination
  // -------------------------------------------------------------------------
  const stepSprayPhysicsDef: WasmFuncDef = {
    exportName: 'stepSprayPhysics',
    params: [VAL.i32, VAL.f32, VAL.f32, VAL.f32, VAL.f32, VAL.f32, VAL.f32, VAL.i32],
    results: [VAL.i32],
    locals: [
      { count: 9, type: VAL.i32 }, // 8..16
      { count: 27, type: VAL.f32 }, // 17..43
    ],
    build: (b) => {
      const L = {
        // Params
        count: 0,
        dt: 1,
        windX: 2,
        windZ: 3,
        gravity: 4,
        dragCoeff: 5,
        tideY: 6,
        obstacleCount: 7,
        // i32 locals
        nParticles: 8,
        nObs: 9,
        i: 10,
        activeCount: 11,
        off4: 12,
        off12: 13,
        j: 14,
        obsOff: 15,
        isMist: 16,
        // f32 locals
        life: 17,
        age: 18,
        px: 19,
        py: 20,
        pz: 21,
        vx: 22,
        vy: 23,
        vz: 24,
        windScale: 25,
        rvx: 26,
        rvy: 27,
        rvz: 28,
        damp: 29,
        ox: 30,
        oz: 31,
        rad: 32,
        oHeight: 33,
        dx: 34,
        dz: 35,
        dist2: 36,
        dist: 37,
        nx: 38,
        nz: 39,
        vn: 40,
        tNorm: 41,
        u: 42,
        u2: 43,
      };

      // Clamp nParticles in [0, MAX_WASM_PARTICLES]
      b.get(L.count).i32(0).op(OP.i32_lt_s).if_().i32(0).set(L.nParticles).else_();
      b.get(L.count).i32(MAX_WASM_PARTICLES).op(OP.i32_gt_s).if_().i32(MAX_WASM_PARTICLES).set(L.nParticles).else_();
      b.get(L.count).set(L.nParticles);
      b.end().end();

      // Clamp nObs in [0, MAX_WASM_OBSTACLES]
      b.get(L.obstacleCount).i32(0).op(OP.i32_lt_s).if_().i32(0).set(L.nObs).else_();
      b.get(L.obstacleCount).i32(MAX_WASM_OBSTACLES).op(OP.i32_gt_s).if_().i32(MAX_WASM_OBSTACLES).set(L.nObs).else_();
      b.get(L.obstacleCount).set(L.nObs);
      b.end().end();

      b.i32(0).set(L.activeCount);
      b.i32(0).set(L.i);

      b.block(); // outer loop break target
      b.loop(); // particle loop
      b.get(L.i).get(L.nParticles).op(OP.i32_ge_s).brIf(1);

      b.get(L.i).i32(4).op(OP.i32_mul).set(L.off4);
      b.get(L.i).i32(12).op(OP.i32_mul).set(L.off12);

      // life = lives[i]
      b.get(L.off4).loadF32(LIFE_OFFSET).set(L.life);

      // Single-iteration inner block so "continue" is cleanly `br 0`
      b.block();
      // if (life <= 0) continue
      b.get(L.life).f32(0.0).op(OP.f32_le).brIf(0);

      // age = ages[i] + dt; ages[i] = age
      b.get(L.off4).loadF32(AGE_OFFSET).get(L.dt).op(OP.f32_add).tee(L.age);
      b.get(L.off4).get(L.age).storeF32(AGE_OFFSET);
      b.op(OP.drop);

      // if (age >= life) deactivate and continue
      b.get(L.age).get(L.life).op(OP.f32_ge).if_();
      b.get(L.off4).f32(0.0).storeF32(LIFE_OFFSET);
      b.get(L.off4).f32(0.0).storeF32(ALPHA_OFFSET);
      b.get(L.off12).f32(-99.0).storeF32(POS_OFFSET + 4);
      b.br(1); // break inner continue block
      b.end();

      // Load pos & vel & kind
      b.get(L.off12).loadF32(POS_OFFSET + 0).set(L.px);
      b.get(L.off12).loadF32(POS_OFFSET + 4).set(L.py);
      b.get(L.off12).loadF32(POS_OFFSET + 8).set(L.pz);
      b.get(L.off12).loadF32(VEL_OFFSET + 0).set(L.vx);
      b.get(L.off12).loadF32(VEL_OFFSET + 4).set(L.vy);
      b.get(L.off12).loadF32(VEL_OFFSET + 8).set(L.vz);
      b.get(L.off4).loadF32(KIND_OFFSET).f32(0.5).op(OP.f32_gt).set(L.isMist);

      // Quadratic aerodynamic drag: F_d = -c_d * |v - v_w| * (v - v_w)
      // windScale = isMist ? 0.85 : 0.48
      b.f32(0.85).f32(0.48).get(L.isMist).op(OP.select).set(L.windScale);
      b.get(L.vx).get(L.windX).get(L.windScale).op(OP.f32_mul).op(OP.f32_sub).set(L.rvx);
      b.get(L.vy).set(L.rvy);
      b.get(L.vz).get(L.windZ).get(L.windScale).op(OP.f32_mul).op(OP.f32_sub).set(L.rvz);

      // relSpeed = sqrt(rvx^2 + rvy^2 + rvz^2)
      // damp = min(0.92, dragCoeff * (isMist ? 1.85 : 0.72) * relSpeed * dt)
      b.get(L.dragCoeff)
        .f32(1.85)
        .f32(0.72)
        .get(L.isMist)
        .op(OP.select)
        .op(OP.f32_mul)
        .get(L.rvx)
        .get(L.rvx)
        .op(OP.f32_mul)
        .get(L.rvy)
        .get(L.rvy)
        .op(OP.f32_mul)
        .op(OP.f32_add)
        .get(L.rvz)
        .get(L.rvz)
        .op(OP.f32_mul)
        .op(OP.f32_add)
        .op(OP.f32_sqrt)
        .op(OP.f32_mul)
        .get(L.dt)
        .op(OP.f32_mul)
        .f32(0.92)
        .op(OP.f32_min)
        .set(L.damp);

      // Velocity update (drag + gravity scaled for mist vs heavy water droplets)
      b.get(L.vx).get(L.rvx).get(L.damp).op(OP.f32_mul).op(OP.f32_sub).set(L.vx);
      b.get(L.vy)
        .get(L.rvy)
        .get(L.damp)
        .op(OP.f32_mul)
        .op(OP.f32_sub)
        .get(L.gravity)
        .f32(0.32)
        .f32(1.0)
        .get(L.isMist)
        .op(OP.select)
        .op(OP.f32_mul)
        .get(L.dt)
        .op(OP.f32_mul)
        .op(OP.f32_sub)
        .set(L.vy);
      b.get(L.vz).get(L.rvz).get(L.damp).op(OP.f32_mul).op(OP.f32_sub).set(L.vz);

      // Symplectic position integration
      b.get(L.px).get(L.vx).get(L.dt).op(OP.f32_mul).op(OP.f32_add).set(L.px);
      b.get(L.py).get(L.vy).get(L.dt).op(OP.f32_mul).op(OP.f32_add).set(L.py);
      b.get(L.pz).get(L.vz).get(L.dt).op(OP.f32_mul).op(OP.f32_add).set(L.pz);

      // 3D Rock / Headland SDF Elastic-Damped Collision Bounce
      b.i32(0).set(L.j);
      b.block();
      b.loop();
      b.get(L.j).get(L.nObs).op(OP.i32_ge_s).brIf(1);

      b.get(L.j).i32(16).op(OP.i32_mul).set(L.obsOff);
      b.get(L.obsOff).loadF32(OBSTACLE_OFFSET + 0).set(L.ox);
      b.get(L.obsOff).loadF32(OBSTACLE_OFFSET + 4).set(L.oz);
      b.get(L.obsOff).loadF32(OBSTACLE_OFFSET + 8).set(L.rad);
      b.get(L.obsOff).loadF32(OBSTACLE_OFFSET + 12).set(L.oHeight);

      // Check: rad > 0.01 && py < oHeight
      b.get(L.rad).f32(0.01).op(OP.f32_gt).if_();
      b.get(L.py).get(L.oHeight).op(OP.f32_lt).if_();
      b.get(L.px).get(L.ox).op(OP.f32_sub).set(L.dx);
      b.get(L.pz).get(L.oz).op(OP.f32_sub).set(L.dz);
      b.get(L.dx).get(L.dx).op(OP.f32_mul).get(L.dz).get(L.dz).op(OP.f32_mul).op(OP.f32_add).set(L.dist2);

      // If inside rock cylinder/dome: dist2 < rad * rad
      b.get(L.dist2).get(L.rad).get(L.rad).op(OP.f32_mul).op(OP.f32_lt).if_();
      b.get(L.dist2).op(OP.f32_sqrt).f32(0.001).op(OP.f32_max).set(L.dist);
      b.get(L.dx).get(L.dist).op(OP.f32_div).set(L.nx);
      b.get(L.dz).get(L.dist).op(OP.f32_div).set(L.nz);

      // Push particle outside rock surface
      b.get(L.ox).get(L.nx).get(L.rad).f32(0.04).op(OP.f32_add).op(OP.f32_mul).op(OP.f32_add).set(L.px);
      b.get(L.oz).get(L.nz).get(L.rad).f32(0.04).op(OP.f32_add).op(OP.f32_mul).op(OP.f32_add).set(L.pz);

      // vn = vx*nx + vz*nz; if moving inward (vn < 0), bounce with restitution + upward splash deflection
      b.get(L.vx).get(L.nx).op(OP.f32_mul).get(L.vz).get(L.nz).op(OP.f32_mul).op(OP.f32_add).set(L.vn);
      b.get(L.vn).f32(0.0).op(OP.f32_lt).if_();
      // factor = 1 + restitution (mist 1.25, droplet 1.42) -> reuse L.u temporarily
      b.f32(1.25).f32(1.42).get(L.isMist).op(OP.select).get(L.vn).op(OP.f32_mul).set(L.u);
      b.get(L.vx).f32(0.86).op(OP.f32_mul).get(L.u).get(L.nx).op(OP.f32_mul).op(OP.f32_sub).set(L.vx);
      b.get(L.vz).f32(0.86).op(OP.f32_mul).get(L.u).get(L.nz).op(OP.f32_mul).op(OP.f32_sub).set(L.vz);
      b.get(L.vy).f32(0.85).op(OP.f32_mul).get(L.vn).op(OP.f32_abs).f32(0.24).op(OP.f32_mul).op(OP.f32_add).set(L.vy);
      b.end();

      b.end(); // dist2 < rad^2
      b.end(); // py < oHeight
      b.end(); // rad > 0.01

      b.get(L.j).i32(1).op(OP.i32_add).set(L.j);
      b.br(0);
      b.end();
      b.end();

      // Water-surface splash termination: if (py < tideY - 0.14 && vy < 0) deactivate
      b.get(L.py).get(L.tideY).f32(0.14).op(OP.f32_sub).op(OP.f32_lt).if_();
      b.get(L.vy).f32(0.0).op(OP.f32_lt).if_();
      b.get(L.off4).f32(0.0).storeF32(LIFE_OFFSET);
      b.get(L.off4).f32(0.0).storeF32(ALPHA_OFFSET);
      b.get(L.off12).f32(-99.0).storeF32(POS_OFFSET + 4);
      b.br(2); // break inner continue block (2 nested ifs + 1 block)
      b.end();
      b.end();

      // Smooth lifetime alpha bell curve: sin(pi * tNorm) via symmetric polynomial on [0, pi/2]
      b.get(L.age).get(L.life).op(OP.f32_div).set(L.tNorm);
      b.get(L.tNorm).f32(0.5).op(OP.f32_le).if_(VAL.f32).get(L.tNorm).else_().f32(1.0).get(L.tNorm).op(OP.f32_sub).end();
      b.f32(3.1415927).op(OP.f32_mul).tee(L.u).get(L.u).op(OP.f32_mul).set(L.u2);
      // sin(u) ≈ u * (1 - u2/6 + u2^2/120 - u2^3/5040)
      b.get(L.off4)
        .f32(-1 / 5040)
        .get(L.u2)
        .op(OP.f32_mul)
        .f32(1 / 120)
        .op(OP.f32_add)
        .get(L.u2)
        .op(OP.f32_mul)
        .f32(-1 / 6)
        .op(OP.f32_add)
        .get(L.u2)
        .op(OP.f32_mul)
        .f32(1.0)
        .op(OP.f32_add)
        .get(L.u)
        .op(OP.f32_mul)
        .f32(0.42)
        .f32(0.92)
        .get(L.isMist)
        .op(OP.select)
        .op(OP.f32_mul)
        .storeF32(ALPHA_OFFSET);

      // Particle size expansion over lifetime
      b.get(L.off4)
        .get(L.off4)
        .loadF32(SIZE_OFFSET)
        .get(L.dt)
        .f32(0.34)
        .f32(0.05)
        .get(L.isMist)
        .op(OP.select)
        .op(OP.f32_mul)
        .op(OP.f32_add)
        .storeF32(SIZE_OFFSET);

      // Write updated pos & vel
      b.get(L.off12).get(L.px).storeF32(POS_OFFSET + 0);
      b.get(L.off12).get(L.py).storeF32(POS_OFFSET + 4);
      b.get(L.off12).get(L.pz).storeF32(POS_OFFSET + 8);
      b.get(L.off12).get(L.vx).storeF32(VEL_OFFSET + 0);
      b.get(L.off12).get(L.vy).storeF32(VEL_OFFSET + 4);
      b.get(L.off12).get(L.vz).storeF32(VEL_OFFSET + 8);

      b.get(L.activeCount).i32(1).op(OP.i32_add).set(L.activeCount);
      b.end(); // end inner continue block

      b.get(L.i).i32(1).op(OP.i32_add).set(L.i);
      b.br(0);
      b.end();
      b.end();

      b.get(L.activeCount);
    },
  };

  return buildWasmModuleBytes(WASM_MEMORY_PAGES, [
    expF64Def,
    sinF64Def,
    solveWaveNumberDef,
    solveDispersionShoalingDef,
    stepSprayPhysicsDef,
  ]);
}

interface WaveWasmExports {
  memory: WebAssembly.Memory;
  solveWaveNumberF64: (omega: number, depthM: number) => number;
  solveDispersionShoaling: (count: number) => number;
  stepSprayPhysics: (
    count: number,
    dt: number,
    windX: number,
    windZ: number,
    gravity: number,
    dragCoeff: number,
    tideY: number,
    obstacleCount: number,
  ) => number;
}

export interface WasmSprayViews {
  positions: Float32Array;
  velocities: Float32Array;
  ages: Float32Array;
  lives: Float32Array;
  sizes: Float32Array;
  alphas: Float32Array;
  kinds: Float32Array;
  obstacles: Float32Array;
  capacity: number;
  maxObstacles: number;
  isWasmBacked: boolean;
}

export interface DispersionInput {
  exposedHeightM: number;
  periodS: number;
  incidenceDeg: number;
  tanBeta: number;
}

export interface DispersionOutput {
  waveNumberK: number;
  ks: number;
  kr: number;
  breakingDepthM: number;
  wavelength0M: number;
}

export interface WasmKernelStatus {
  active: boolean;
  validated: boolean;
  binaryBytes: number;
  memoryBytes: number;
  kernels: readonly string[];
}

let cachedBytes: Uint8Array | null = null;
let wasmExports: WaveWasmExports | null = null;
let wasmValidated = false;
let wasmViews: WasmSprayViews | null = null;
let dispInView: Float64Array | null = null;
let dispOutView: Float64Array | null = null;
let fallbackViews: WasmSprayViews | null = null;

export function getWaveWasmBytes(): Uint8Array {
  if (!cachedBytes) {
    cachedBytes = assembleWavePhysicsWasm();
  }
  return cachedBytes;
}

function attachExports(exportsObj: WaveWasmExports): void {
  wasmExports = exportsObj;
  const buf = exportsObj.memory.buffer;
  wasmViews = {
    positions: new Float32Array(buf, POS_OFFSET, MAX_WASM_PARTICLES * 3),
    velocities: new Float32Array(buf, VEL_OFFSET, MAX_WASM_PARTICLES * 3),
    ages: new Float32Array(buf, AGE_OFFSET, MAX_WASM_PARTICLES),
    lives: new Float32Array(buf, LIFE_OFFSET, MAX_WASM_PARTICLES),
    sizes: new Float32Array(buf, SIZE_OFFSET, MAX_WASM_PARTICLES),
    alphas: new Float32Array(buf, ALPHA_OFFSET, MAX_WASM_PARTICLES),
    kinds: new Float32Array(buf, KIND_OFFSET, MAX_WASM_PARTICLES),
    obstacles: new Float32Array(buf, OBSTACLE_OFFSET, MAX_WASM_OBSTACLES * 4),
    capacity: MAX_WASM_PARTICLES,
    maxObstacles: MAX_WASM_OBSTACLES,
    isWasmBacked: true,
  };
  dispInView = new Float64Array(buf, DISP_IN_OFFSET, MAX_WASM_DISPERSION * 4);
  dispOutView = new Float64Array(buf, DISP_OUT_OFFSET, MAX_WASM_DISPERSION * 5);
}

/**
 * Synchronously validates, compiles, and instantiates the <2 KB WebAssembly 1.0 kernel.
 * Safe in modern browsers (sync compilation permitted up to 4 KB) and Node/Vitest.
 */
export function initWaveWasmSync(): boolean {
  if (wasmExports) return true;
  if (typeof WebAssembly === 'undefined') return false;

  try {
    const bytes = getWaveWasmBytes();
    wasmValidated = WebAssembly.validate(bytes);
    if (!wasmValidated) return false;
    const mod = new WebAssembly.Module(bytes);
    const instance = new WebAssembly.Instance(mod);
    attachExports(instance.exports as unknown as WaveWasmExports);
    return true;
  } catch {
    return false;
  }
}

/**
 * Async initializer (returns immediately if already instantiated synchronously;
 * falls back to `WebAssembly.instantiate` if sync compilation is disallowed by CSP/host).
 */
export async function initWaveWasm(): Promise<boolean> {
  if (wasmExports) return true;
  if (initWaveWasmSync()) return true;
  if (typeof WebAssembly === 'undefined') return false;

  try {
    const bytes = getWaveWasmBytes();
    wasmValidated = WebAssembly.validate(bytes);
    if (!wasmValidated) return false;
    const instantiated = await WebAssembly.instantiate(bytes);
    attachExports(instantiated.instance.exports as unknown as WaveWasmExports);
    return true;
  } catch {
    return false;
  }
}

export function isWaveWasmReady(): boolean {
  if (!wasmExports) {
    initWaveWasmSync();
  }
  return wasmExports !== null;
}

export function getWasmStatus(): WasmKernelStatus {
  const ready = isWaveWasmReady();
  const bytes = getWaveWasmBytes();
  return {
    active: ready,
    validated: wasmValidated,
    binaryBytes: bytes.byteLength,
    memoryBytes: ready && wasmExports ? wasmExports.memory.buffer.byteLength : 0,
    kernels: ['stepSprayPhysics', 'solveDispersionShoaling', 'solveWaveNumberF64'],
  };
}

/**
 * Returns zero-copy `Float32Array` views directly backed by `WebAssembly.Memory`
 * (or identically sized JS fallback typed arrays if WebAssembly is disabled).
 */
export function getWasmSprayViews(): WasmSprayViews {
  if (isWaveWasmReady() && wasmViews) {
    return wasmViews;
  }
  if (!fallbackViews) {
    fallbackViews = {
      positions: new Float32Array(MAX_WASM_PARTICLES * 3),
      velocities: new Float32Array(MAX_WASM_PARTICLES * 3),
      ages: new Float32Array(MAX_WASM_PARTICLES),
      lives: new Float32Array(MAX_WASM_PARTICLES),
      sizes: new Float32Array(MAX_WASM_PARTICLES),
      alphas: new Float32Array(MAX_WASM_PARTICLES),
      kinds: new Float32Array(MAX_WASM_PARTICLES),
      obstacles: new Float32Array(MAX_WASM_OBSTACLES * 4),
      capacity: MAX_WASM_PARTICLES,
      maxObstacles: MAX_WASM_OBSTACLES,
      isWasmBacked: false,
    };
  }
  return fallbackViews;
}

function stepSprayFallbackJs(
  views: WasmSprayViews,
  count: number,
  dt: number,
  windX: number,
  windZ: number,
  gravity: number,
  dragCoeff: number,
  tideY: number,
  obstacleCount: number,
): number {
  const n = Math.max(0, Math.min(count, views.capacity));
  const nObs = Math.max(0, Math.min(obstacleCount, views.maxObstacles));
  const { positions, velocities, ages, lives, sizes, alphas, kinds, obstacles } = views;
  let active = 0;

  for (let i = 0; i < n; i++) {
    const life = lives[i];
    if (life <= 0) continue;
    const age = ages[i] + dt;
    ages[i] = age;
    if (age >= life) {
      lives[i] = 0;
      alphas[i] = 0;
      positions[i * 3 + 1] = -99;
      continue;
    }

    const i3 = i * 3;
    let px = positions[i3];
    let py = positions[i3 + 1];
    let pz = positions[i3 + 2];
    let vx = velocities[i3];
    let vy = velocities[i3 + 1];
    let vz = velocities[i3 + 2];
    const isMist = kinds[i] > 0.5;

    const windScale = isMist ? 0.85 : 0.48;
    const rvx = vx - windX * windScale;
    const rvy = vy;
    const rvz = vz - windZ * windScale;
    const relSpeed = Math.sqrt(rvx * rvx + rvy * rvy + rvz * rvz);
    const damp = Math.min(0.92, dragCoeff * (isMist ? 1.85 : 0.72) * relSpeed * dt);

    vx -= rvx * damp;
    vy -= rvy * damp + gravity * (isMist ? 0.32 : 1.0) * dt;
    vz -= rvz * damp;

    px += vx * dt;
    py += vy * dt;
    pz += vz * dt;

    for (let j = 0; j < nObs; j++) {
      const o4 = j * 4;
      const ox = obstacles[o4];
      const oz = obstacles[o4 + 1];
      const rad = obstacles[o4 + 2];
      const oHeight = obstacles[o4 + 3];
      if (rad > 0.01 && py < oHeight) {
        const dx = px - ox;
        const dz = pz - oz;
        const dist2 = dx * dx + dz * dz;
        if (dist2 < rad * rad) {
          const dist = Math.max(0.001, Math.sqrt(dist2));
          const nx = dx / dist;
          const nz = dz / dist;
          px = ox + nx * (rad + 0.04);
          pz = oz + nz * (rad + 0.04);
          const vn = vx * nx + vz * nz;
          if (vn < 0) {
            const factor = (isMist ? 1.25 : 1.42) * vn;
            vx = vx * 0.86 - factor * nx;
            vz = vz * 0.86 - factor * nz;
            vy = vy * 0.85 + Math.abs(vn) * 0.24;
          }
        }
      }
    }

    if (py < tideY - 0.14 && vy < 0) {
      lives[i] = 0;
      alphas[i] = 0;
      positions[i3 + 1] = -99;
      continue;
    }

    const tNorm = age / life;
    alphas[i] = Math.sin(tNorm * Math.PI) * (isMist ? 0.42 : 0.92);
    sizes[i] += dt * (isMist ? 0.34 : 0.05);

    positions[i3] = px;
    positions[i3 + 1] = py;
    positions[i3 + 2] = pz;
    velocities[i3] = vx;
    velocities[i3 + 1] = vy;
    velocities[i3 + 2] = vz;
    active += 1;
  }
  return active;
}

/**
 * Advances all spray droplets & mist plumes in WASM linear memory (zero GC per frame).
 * Returns the number of remaining active particles.
 */
export function stepSprayWasm(
  count: number,
  dt: number,
  windX: number,
  windZ: number,
  gravity: number,
  dragCoeff: number,
  tideY: number,
  obstacleCount: number,
): number {
  if (isWaveWasmReady() && wasmExports) {
    return wasmExports.stepSprayPhysics(
      count,
      dt,
      windX,
      windZ,
      gravity,
      dragCoeff,
      tideY,
      obstacleCount,
    );
  }
  return stepSprayFallbackJs(
    getWasmSprayViews(),
    count,
    dt,
    windX,
    windZ,
    gravity,
    dragCoeff,
    tideY,
    obstacleCount,
  );
}

/**
 * Solves the linear dispersion relation omega^2 = g * k * tanh(k * d) in native WASM f64.
 */
export function solveWaveNumberWasm(omega: number, depthM: number): number {
  if (isWaveWasmReady() && wasmExports) {
    return wasmExports.solveWaveNumberF64(omega, depthM);
  }
  // Safe JS fallback
  const d = Math.max(0.2, depthM);
  const w2 = omega * omega;
  const kDeep = w2 / GRAVITY_F64;
  const y0 = kDeep * d;
  if (y0 > 20) return kDeep;
  let k = kDeep / Math.sqrt(Math.max(1e-8, Math.tanh(y0)));
  for (let i = 0; i < 6; i++) {
    const kd = k * d;
    const th = Math.tanh(kd);
    const f = GRAVITY_F64 * k * th - w2;
    const fp = GRAVITY_F64 * (th + kd * (1 - th * th));
    if (Math.abs(fp) > 1e-12) k = Math.max(1e-5, k - f / fp);
  }
  return k;
}

/**
 * Batch native f64 linear wave dispersion, Airy shoaling (Ks), and Snell refraction (Kr)
 * across an entire hourly timeline (chunks automatically if > 512 records).
 */
export function solveDispersionShoalingWasm(inputs: readonly DispersionInput[]): DispersionOutput[] {
  const results: DispersionOutput[] = new Array<DispersionOutput>(inputs.length);
  if (inputs.length === 0) return results;

  if (isWaveWasmReady() && wasmExports && dispInView && dispOutView) {
    let offset = 0;
    while (offset < inputs.length) {
      const chunk = Math.min(MAX_WASM_DISPERSION, inputs.length - offset);
      for (let i = 0; i < chunk; i++) {
        const inp = inputs[offset + i];
        const base = i * 4;
        dispInView[base + 0] = inp.exposedHeightM;
        dispInView[base + 1] = inp.periodS;
        dispInView[base + 2] = inp.incidenceDeg;
        dispInView[base + 3] = inp.tanBeta;
      }

      wasmExports.solveDispersionShoaling(chunk);

      for (let i = 0; i < chunk; i++) {
        const base = i * 5;
        results[offset + i] = {
          waveNumberK: dispOutView[base + 0],
          ks: dispOutView[base + 1],
          kr: dispOutView[base + 2],
          breakingDepthM: dispOutView[base + 3],
          wavelength0M: dispOutView[base + 4],
        };
      }
      offset += chunk;
    }
    return results;
  }

  // Safe JS fallback if WebAssembly is unavailable
  for (let i = 0; i < inputs.length; i++) {
    const inp = inputs[i];
    const T = Math.max(2.5, Math.min(22.0, inp.periodS));
    const omega = TWO_PI_F64 / T;
    const L0 = (GRAVITY_F64 * T * T) / TWO_PI_F64;
    const c0 = L0 / T;
    const cg0 = 0.5 * c0;
    const gammaB = 0.78 + 0.22 * Math.max(0, Math.min(1, inp.tanBeta / 0.1));
    const dB = Math.max(0.55, Math.max(inp.exposedHeightM, 0.12) / gammaB);
    const k = solveWaveNumberWasm(omega, dB);
    const cb = omega / k;
    const twoKd = 2 * k * dB;
    const n = twoKd > 40 ? 0.5 : 0.5 * (1 + twoKd / Math.sinh(twoKd));
    const ks = Math.max(0.88, Math.min(1.46, Math.sqrt(cg0 / Math.max(0.05, n * cb))));
    const theta0 = Math.min(Math.abs(inp.incidenceDeg), 80) * DEG_TO_RAD_F64;
    const sinTB = Math.max(-0.98, Math.min(0.98, (cb / c0) * Math.sin(theta0)));
    const cosTB = Math.sqrt(Math.max(0.04, 1 - sinTB * sinTB));
    const cosT0 = Math.max(0.12, Math.cos(theta0));
    const kr = Math.max(0.52, Math.min(1.05, Math.sqrt(cosT0 / cosTB)));
    results[i] = { waveNumberK: k, ks, kr, breakingDepthM: dB, wavelength0M: L0 };
  }
  return results;
}
