// Rust's `f64::mul_add` is a fused multiply-add with a single rounding. JavaScript has no
// fma, so this computes `a * b + c` exactly with BigInt and rounds once.

const view = new DataView(new ArrayBuffer(8));
const EXPONENT_MASK = (1 << 11) - 1;
const HIGH_FRACTION_MASK = (1 << 20) - 1;
const EXPONENT_BIAS = 1075;
const SUBNORMAL_EXPONENT = -1074;
const SAFE_SCALE_EXPONENT = -1000;

interface Exact {
  mantissa: bigint;
  exponent: number;
}

function decompose(value: number): Exact {
  view.setFloat64(0, value);
  const high = view.getUint32(0);
  const low = view.getUint32(4);
  const sign = high >>> 31 === 1 ? -1n : 1n;
  const biased = (high >>> 20) & EXPONENT_MASK;
  const fraction = (BigInt(high & HIGH_FRACTION_MASK) << 32n) | BigInt(low);
  if (biased === 0) {
    return { mantissa: sign * fraction, exponent: SUBNORMAL_EXPONENT };
  }
  return { mantissa: sign * (fraction | (1n << 52n)), exponent: biased - EXPONENT_BIAS };
}

export function fma(left: number, right: number, addend: number): number {
  const unfused = left * right + addend;
  if (left === 0 || right === 0 || addend === 0 || !Number.isFinite(unfused)) {
    return unfused;
  }
  const lhs = decompose(left);
  const rhs = decompose(right);
  const add = decompose(addend);
  const productExponent = lhs.exponent + rhs.exponent;
  const exponent = Math.min(productExponent, add.exponent);
  const sum =
    ((lhs.mantissa * rhs.mantissa) << BigInt(productExponent - exponent)) +
    (add.mantissa << BigInt(add.exponent - exponent));
  // Number(bigint) rounds to nearest, ties to even, and scaling by a power of two is exact.
  // Operands far apart in magnitude overflow the conversion; there the smaller term cannot
  // change the rounding, so the unfused result is already correct.
  const scaled = Number(sum);
  if (!Number.isFinite(scaled)) {
    return unfused;
  }
  const head = Math.max(exponent, SAFE_SCALE_EXPONENT);
  return scaled * 2 ** head * 2 ** (exponent - head);
}
