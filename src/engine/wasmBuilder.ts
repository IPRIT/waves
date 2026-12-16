/**
 * Minimal, zero-dependency, spec-compliant WebAssembly 1.0 binary encoder.
 * Produces genuine IEEE-754 WebAssembly binary modules (`\0asm\x01\0\0\0`)
 * validated by `WebAssembly.validate()` and executed natively by the engine's
 * Liftoff/TurboFan/Ion/FTL JIT compilers.
 */

export const VAL = {
  i32: 0x7f,
  i64: 0x7e,
  f32: 0x7d,
  f64: 0x7c,
  void: 0x40,
} as const;

export const OP = {
  // Control flow
  block: 0x02,
  loop: 0x03,
  if: 0x04,
  else: 0x05,
  end: 0x0b,
  br: 0x0c,
  br_if: 0x0d,
  return: 0x0f,
  call: 0x10,
  drop: 0x1a,
  select: 0x1b,

  // Variables & linear memory
  local_get: 0x20,
  local_set: 0x21,
  local_tee: 0x22,
  f32_load: 0x2a,
  f64_load: 0x2b,
  f32_store: 0x38,
  f64_store: 0x39,

  // Constants
  i32_const: 0x41,
  i64_const: 0x42,
  f32_const: 0x43,
  f64_const: 0x44,

  // Comparisons
  i32_lt_s: 0x48,
  i32_gt_s: 0x4a,
  i32_le_s: 0x4c,
  i32_ge_s: 0x4e,
  f32_lt: 0x5d,
  f32_gt: 0x5e,
  f32_le: 0x5f,
  f32_ge: 0x60,
  f64_lt: 0x63,
  f64_gt: 0x64,
  f64_le: 0x65,
  f64_ge: 0x66,

  // Numeric
  i32_add: 0x6a,
  i32_sub: 0x6b,
  i32_mul: 0x6c,
  i32_shl: 0x74,
  i64_shl: 0x86,

  f32_abs: 0x8b,
  f32_neg: 0x8c,
  f32_sqrt: 0x91,
  f32_add: 0x92,
  f32_sub: 0x93,
  f32_mul: 0x94,
  f32_div: 0x95,
  f32_min: 0x96,
  f32_max: 0x97,

  f64_abs: 0x99,
  f64_neg: 0x9a,
  f64_nearest: 0x9e,
  f64_sqrt: 0x9f,
  f64_add: 0xa0,
  f64_sub: 0xa1,
  f64_mul: 0xa2,
  f64_div: 0xa3,
  f64_min: 0xa4,
  f64_max: 0xa5,

  // Conversions & reinterprets
  i32_trunc_f64_s: 0xaa,
  i64_extend_i32_s: 0xac,
  f64_convert_i32_s: 0xb7,
  f64_reinterpret_i64: 0xbf,
} as const;

export function encodeU32(value: number): number[] {
  let v = value >>> 0;
  const out: number[] = [];
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    out.push(byte);
  } while (v !== 0);
  return out;
}

export function encodeS32(value: number): number[] {
  let v = value | 0;
  const out: number[] = [];
  let more = true;
  while (more) {
    let byte = v & 0x7f;
    v >>= 7;
    if ((v === 0 && (byte & 0x40) === 0) || (v === -1 && (byte & 0x40) !== 0)) {
      more = false;
    } else {
      byte |= 0x80;
    }
    out.push(byte);
  }
  return out;
}

const f32Buf = new ArrayBuffer(4);
const f32View = new DataView(f32Buf);
const f32Bytes = new Uint8Array(f32Buf);

export function encodeF32(value: number): number[] {
  f32View.setFloat32(0, value, true);
  return [f32Bytes[0], f32Bytes[1], f32Bytes[2], f32Bytes[3]];
}

const f64Buf = new ArrayBuffer(8);
const f64View = new DataView(f64Buf);
const f64Bytes = new Uint8Array(f64Buf);

export function encodeF64(value: number): number[] {
  f64View.setFloat64(0, value, true);
  return [
    f64Bytes[0],
    f64Bytes[1],
    f64Bytes[2],
    f64Bytes[3],
    f64Bytes[4],
    f64Bytes[5],
    f64Bytes[6],
    f64Bytes[7],
  ];
}

export function encodeStr(str: string): number[] {
  const chars = Array.from(str).map((c) => c.charCodeAt(0));
  return [...encodeU32(chars.length), ...chars];
}

export function encodeSection(sectionId: number, payload: number[]): number[] {
  return [sectionId, ...encodeU32(payload.length), ...payload];
}

export function encodeVec(items: number[][]): number[] {
  const out = encodeU32(items.length);
  for (const item of items) {
    out.push(...item);
  }
  return out;
}

export class WasmCodeBuilder {
  readonly bytes: number[] = [];

  op(opcode: number): this {
    this.bytes.push(opcode);
    return this;
  }

  raw(...b: number[]): this {
    this.bytes.push(...b);
    return this;
  }

  block(blockType: number = VAL.void): this {
    this.bytes.push(OP.block, blockType);
    return this;
  }

  loop(blockType: number = VAL.void): this {
    this.bytes.push(OP.loop, blockType);
    return this;
  }

  if_(blockType: number = VAL.void): this {
    this.bytes.push(OP.if, blockType);
    return this;
  }

  else_(): this {
    this.bytes.push(OP.else);
    return this;
  }

  end(): this {
    this.bytes.push(OP.end);
    return this;
  }

  br(label: number): this {
    this.bytes.push(OP.br, ...encodeU32(label));
    return this;
  }

  brIf(label: number): this {
    this.bytes.push(OP.br_if, ...encodeU32(label));
    return this;
  }

  call(funcIndex: number): this {
    this.bytes.push(OP.call, ...encodeU32(funcIndex));
    return this;
  }

  get(localIdx: number): this {
    this.bytes.push(OP.local_get, ...encodeU32(localIdx));
    return this;
  }

  set(localIdx: number): this {
    this.bytes.push(OP.local_set, ...encodeU32(localIdx));
    return this;
  }

  tee(localIdx: number): this {
    this.bytes.push(OP.local_tee, ...encodeU32(localIdx));
    return this;
  }

  i32(val: number): this {
    this.bytes.push(OP.i32_const, ...encodeS32(val));
    return this;
  }

  i64(val: number): this {
    this.bytes.push(OP.i64_const, ...encodeS32(val));
    return this;
  }

  f32(val: number): this {
    this.bytes.push(OP.f32_const, ...encodeF32(val));
    return this;
  }

  f64(val: number): this {
    this.bytes.push(OP.f64_const, ...encodeF64(val));
    return this;
  }

  loadF32(offset = 0): this {
    this.bytes.push(OP.f32_load, 2, ...encodeU32(offset));
    return this;
  }

  storeF32(offset = 0): this {
    this.bytes.push(OP.f32_store, 2, ...encodeU32(offset));
    return this;
  }

  loadF64(offset = 0): this {
    this.bytes.push(OP.f64_load, 3, ...encodeU32(offset));
    return this;
  }

  storeF64(offset = 0): this {
    this.bytes.push(OP.f64_store, 3, ...encodeU32(offset));
    return this;
  }
}

export interface WasmFuncDef {
  params: number[];
  results: number[];
  locals: Array<{ count: number; type: number }>;
  exportName?: string;
  build: (b: WasmCodeBuilder) => void;
}

export function buildWasmModuleBytes(memoryPages: number, funcs: WasmFuncDef[]): Uint8Array {
  const typeEntries: number[][] = [];
  const funcTypeIndices: number[] = [];
  const exportEntries: number[][] = [];
  const codeBodies: number[][] = [];

  // Export memory as "memory" (kind = 0x02, index = 0)
  exportEntries.push([...encodeStr('memory'), 0x02, 0x00]);

  funcs.forEach((fn, idx) => {
    const typeEntry = [
      0x60,
      ...encodeU32(fn.params.length),
      ...fn.params,
      ...encodeU32(fn.results.length),
      ...fn.results,
    ];
    typeEntries.push(typeEntry);
    funcTypeIndices.push(idx);

    if (fn.exportName) {
      exportEntries.push([...encodeStr(fn.exportName), 0x00, ...encodeU32(idx)]);
    }

    const cb = new WasmCodeBuilder();
    fn.build(cb);
    cb.end(); // function closing end

    const localDecls = encodeVec(fn.locals.map((l) => [...encodeU32(l.count), l.type]));
    const body = [...localDecls, ...cb.bytes];
    codeBodies.push([...encodeU32(body.length), ...body]);
  });

  const sections: number[] = [
    // WebAssembly 1.0 Magic + Version
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    // Type section (1)
    ...encodeSection(1, encodeVec(typeEntries)),
    // Function section (3)
    ...encodeSection(3, [...encodeU32(funcTypeIndices.length), ...funcTypeIndices.flatMap(encodeU32)]),
    // Memory section (5): min = memoryPages, no max
    ...encodeSection(5, [0x01, 0x00, ...encodeU32(memoryPages)]),
    // Export section (7)
    ...encodeSection(7, encodeVec(exportEntries)),
    // Code section (10)
    ...encodeSection(10, encodeVec(codeBodies)),
  ];

  return new Uint8Array(sections);
}
