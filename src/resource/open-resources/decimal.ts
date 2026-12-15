// Exact ratios also cover non-terminating miles / mpg. Convert to safe integer
// cents only at a named boundary. Never coerce an empty value or null to zero.
export function decimal(value: unknown): Decimal {
  if (value instanceof Decimal) return value
  if (typeof value !== 'number' && typeof value !== 'string') throw Error('缺少数值')
  if (typeof value === 'number' && value > Number.MAX_SAFE_INTEGER) throw Error('输入溢出')
  const text = String(value)
  if (!/^(0|[1-9]\d{0,15})(\.\d{1,18})?$/.test(text)) throw Error('需要非负十进制数')
  const [whole, fraction = ''] = text.split('.')
  const n = BigInt(whole + fraction), d = 10n ** BigInt(fraction.length)
  if (n > BigInt(Number.MAX_SAFE_INTEGER) * d) throw Error('输入溢出')
  return new Decimal(n, d)
}

class Decimal {
  readonly #n: bigint
  readonly #d: bigint

  constructor(n: bigint, d: bigint) {
    if (d <= 0n) throw Error('分母必须为正')
    this.#n = n
    this.#d = d
  }

  plus(value: unknown): Decimal {
    const b = decimal(value)
    return new Decimal(this.#n * b.#d + b.#n * this.#d, this.#d * b.#d)
  }
  minus(value: unknown): Decimal {
    const b = decimal(value)
    return new Decimal(this.#n * b.#d - b.#n * this.#d, this.#d * b.#d)
  }
  times(value: unknown): Decimal {
    const b = decimal(value)
    return new Decimal(this.#n * b.#n, this.#d * b.#d)
  }
  div(value: unknown): Decimal {
    const b = decimal(value)
    return new Decimal(this.#n * b.#d, this.#d * b.#n)
  }
  compare(value: unknown) {
    const b = decimal(value)
    const difference = this.#n * b.#d - b.#n * this.#d
    return difference > 0n ? 1 : difference < 0n ? -1 : 0
  }
  checkRange() {
    if (this.#n * 100n > BigInt(Number.MAX_SAFE_INTEGER) * this.#d) throw Error('数值超出可用范围')
  }
  cents(mode: 'floor' | 'ceil' | 'nearest' | 'exact') {
    const n = this.#n * 100n
    const rem = n % this.#d
    let amount = n / this.#d
    if (mode === 'exact' && rem) throw Error('金额不是整数美分')
    if (mode === 'floor' && rem < 0n) amount--
    if (mode === 'ceil' && rem > 0n) amount++
    if (mode === 'nearest') {
      if (rem * 2n >= this.#d) amount++
      if (rem * 2n < -this.#d) amount--
    }
    if (!Number.isSafeInteger(Number(amount))) throw Error('美分金额溢出')
    return Number(amount)
  }
}
