/** Bedrock Molang 内置 math.* 角度制三角函数与常用插值/随机函数实现。 */
import { DEG_TO_RAD, RAD_TO_DEG } from '../math'
import { MAX_LOOP_ITERATIONS, MolangError } from './ast'

function numArg(args: readonly number[], idx: number, fallback = 0): number {
  const val = args[idx]
  return val !== undefined && Number.isFinite(val) ? val : fallback
}

function clampVal(v: number, lo: number, hi: number): number {
  const min = Math.min(lo, hi)
  const max = Math.max(lo, hi)
  return Math.max(min, Math.min(max, v))
}

function lerpRotateDeg(start: number, end: number, t: number): number {
  const s = ((start % 360) + 360) % 360
  const e = ((end % 360) + 360) % 360
  let diff = e - s
  if (diff > 180) diff -= 360
  if (diff < -180) diff += 360
  return s + diff * t
}

function dieRoll(args: readonly number[], rng: () => number, integer: boolean): number {
  const count = Math.max(0, Math.floor(numArg(args, 0, 1)))
  if (count > MAX_LOOP_ITERATIONS) {
    throw new MolangError(`Die roll count ${count} exceeds limit (${MAX_LOOP_ITERATIONS})`)
  }
  const lo = numArg(args, 1, 0)
  const hi = numArg(args, 2, 1)
  const min = Math.min(lo, hi)
  const max = Math.max(lo, hi)
  let sum = 0
  for (let i = 0; i < count; i++) {
    const sample = integer
      ? Math.floor(rng() * (Math.floor(max) - Math.ceil(min) + 1)) + Math.ceil(min)
      : min + rng() * (max - min)
    sum += sample
  }
  return sum
}

const MATH_TABLE: Readonly<Record<string, (args: readonly number[], rng: () => number) => number>> =
  {
    pi: () => Math.PI,
    abs: (a) => Math.abs(numArg(a, 0)),
    ceil: (a) => Math.ceil(numArg(a, 0)),
    floor: (a) => Math.floor(numArg(a, 0)),
    round: (a) => Math.round(numArg(a, 0)),
    trunc: (a) => Math.trunc(numArg(a, 0)),
    sin: (a) => Math.sin(numArg(a, 0) * DEG_TO_RAD),
    cos: (a) => Math.cos(numArg(a, 0) * DEG_TO_RAD),
    tan: (a) => Math.tan(numArg(a, 0) * DEG_TO_RAD),
    asin: (a) => Math.asin(clampVal(numArg(a, 0), -1, 1)) * RAD_TO_DEG,
    acos: (a) => Math.acos(clampVal(numArg(a, 0), -1, 1)) * RAD_TO_DEG,
    atan: (a) => Math.atan(numArg(a, 0)) * RAD_TO_DEG,
    atan2: (a) => Math.atan2(numArg(a, 0), numArg(a, 1)) * RAD_TO_DEG,
    clamp: (a) => clampVal(numArg(a, 0), numArg(a, 1), numArg(a, 2)),
    lerp: (a) => {
      const start = numArg(a, 0)
      return start + (numArg(a, 1) - start) * numArg(a, 2)
    },
    lerprotate: (a) => lerpRotateDeg(numArg(a, 0), numArg(a, 1), numArg(a, 2)),
    min: (a) => (a.length ? Math.min(...a) : 0),
    max: (a) => (a.length ? Math.max(...a) : 0),
    mod: (a) => {
      const den = numArg(a, 1, 1)
      return den === 0 ? 0 : numArg(a, 0) % den
    },
    pow: (a) => Math.pow(numArg(a, 0), numArg(a, 1, 1)),
    sqrt: (a) => Math.sqrt(Math.max(0, numArg(a, 0))),
    exp: (a) => Math.exp(numArg(a, 0)),
    ln: (a) => {
      const x = numArg(a, 0)
      return x > 0 ? Math.log(x) : 0
    },
    hermite_blend: (a) => {
      const t = numArg(a, 0)
      return 3 * t * t - 2 * t * t * t
    },
    random: (a, rng) => {
      const lo = numArg(a, 0, 0)
      const hi = numArg(a, 1, 1)
      return lo + rng() * (hi - lo)
    },
    random_integer: (a, rng) => dieRoll([1, numArg(a, 0, 0), numArg(a, 1, 1)], rng, true),
    die_roll: (a, rng) => dieRoll(a, rng, false),
    die_roll_integer: (a, rng) => dieRoll(a, rng, true),
    copy_sign: (a) => Math.abs(numArg(a, 0)) * (numArg(a, 1) < 0 ? -1 : 1),
    sign: (a) => Math.sign(numArg(a, 0))
  }

export function evaluateMathBuiltin(
  fnName: string,
  args: readonly number[],
  rng: () => number
): number {
  const fn = MATH_TABLE[fnName.toLowerCase()]
  if (!fn) return 0
  const res = fn(args, rng)
  return Number.isFinite(res) ? res : 0
}
