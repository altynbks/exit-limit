import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import * as model from '../src/features/scan/model.ts'

const { liquidityChange, mintFrom, plainText, quickMints, recent } = model

test('extracts valid mints without treating Solana Pay recipients as tokens', () => {
  const { SOL, BONK, JUP } = quickMints
  assert.deepEqual(Object.values(quickMints).map(mintFrom), [SOL, BONK, JUP])
  assert.equal(mintFrom(`solana:${SOL}?spl-token=${BONK}`), BONK)
  assert.equal(mintFrom(`solana:${SOL}?amount=2`), null)
  assert.equal(mintFrom(`solana:${SOL}`), SOL)
  assert.equal(mintFrom(`https://solscan.io/token/${JUP}?x=1`), JUP)
  assert.equal(mintFrom('1'.repeat(44)), null)
  assert.equal(plainText('Token\u{1F680}'), 'Token')
})

test('history caps at 10, deduplicates, and compares only matching pools', () => {
  const item = { mint: quickMints.SOL, name: 'Solana', symbol: 'SOL', liquidity: 10, pool: 'A', time: 1 }
  const entries: model.Entry[] = Array.from({ length: 10 }, (_, i) => ({ ...item, mint: `${i}` }))
  assert.equal(recent(entries, item).length, 10)
  assert.deepEqual(recent([item], { ...item, time: 2 }), [{ ...item, time: 2 }])
  const scan = { pool_address: 'A', liquidity_usd: 20 } as model.Scan
  assert.equal(liquidityChange(scan, item), '+$10.00 liquidity vs last scan')
  assert.equal(liquidityChange(scan, { ...item, pool: 'B' }), 'Pool changed since last scan')
})
