/**
 * Aritmética decimal exata para valores financeiros (4 casas, como `numeric(18,4)` no banco).
 * Nunca usar float para dinheiro: tudo vira BigInt escalado por 10^4.
 */
const SCALE = 10_000n;

export function toUnits(v: string | null | undefined): bigint | null {
  if (v === null || v === undefined || v === '') return null;
  const m = /^(-?)(\d+)(?:\.(\d{1,4}))?$/.exec(v.trim());
  if (!m) throw new Error(`decimal inválido: ${v}`);
  const units = BigInt(m[2]!) * SCALE + BigInt((m[3] ?? '').padEnd(4, '0'));
  return m[1] ? -units : units;
}

export function fromUnits(u: bigint): string {
  const neg = u < 0n;
  const a = neg ? -u : u;
  return `${neg ? '-' : ''}${a / SCALE}.${(a % SCALE).toString().padStart(4, '0')}`;
}

/** Divisão com arredondamento "half up" (comercial). */
function divRound(n: bigint, d: bigint): bigint {
  const neg = (n < 0n) !== (d < 0n);
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  const q = (an * 2n + ad) / (2n * ad);
  return neg ? -q : q;
}

/** base × percent / 100, com percent em decimal (ex.: "5.5" = 5,5%). Resultado arredondado a 2 casas (centavos). */
export function percentOf(base: string, percent: string): string {
  const raw = divRound(toUnits(base)! * toUnits(percent)!, SCALE * 100n); // em unidades de 10^-4
  return fromUnits(divRound(raw, 100n) * 100n);
}

export function sum(...vs: Array<string | null | undefined>): string {
  return fromUnits(vs.reduce<bigint>((acc, v) => acc + (toUnits(v) ?? 0n), 0n));
}

export function sub(a: string, b: string): string {
  return fromUnits(toUnits(a)! - toUnits(b)!);
}

export const eqMoney = (a: string | null, b: string | null) => (a === null || b === null ? a === b : toUnits(a) === toUnits(b));
