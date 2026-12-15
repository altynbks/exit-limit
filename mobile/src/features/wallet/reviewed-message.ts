import { getCompiledTransactionMessageDecoder, type Transaction } from '@solana/kit'

const computeBudget = 'ComputeBudget111111111111111111111111111111'
const lighthouse = 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95'
// Lighthouse variants 2–17 are assertions. Variants 0 and 1 write/close memory
// and must never be accepted as wallet-added instructions.
const firstAssertion = 2
const lastAssertion = 17

function describeMessage(bytes: Transaction['messageBytes']) {
  const message = getCompiledTransactionMessageDecoder().decode(bytes)
  if (message.version !== 0) throw new Error('Unsupported transaction version')
  const { header, staticAccounts } = message
  const staticKeys = staticAccounts.map((account, index) => {
    const signer = index < header.numSignerAccounts
    const writable = signer
      ? index < header.numSignerAccounts - header.numReadonlySignerAccounts
      : index < staticAccounts.length - header.numReadonlyNonSignerAccounts
    return { id: account, signer, writable }
  })
  const lookups = message.addressTableLookups ?? []
  const loaded = (writable: boolean) =>
    lookups.flatMap((lookup) =>
      (writable ? lookup.writableIndexes : lookup.readonlyIndexes).map((index) => ({
        id: `${lookup.lookupTableAddress}/${index}`,
        signer: false,
        writable,
      })),
    )
  const keys = [...staticKeys, ...loaded(true), ...loaded(false)]
  const accounts = new Map(keys.map((key) => [key.id, key]))
  const keyAt = (index: number) => {
    const key = keys[index]
    if (!key) throw new Error('Invalid transaction account index')
    return key
  }
  if (accounts.size !== keys.length || header.numSignerAccounts !== 1 || !staticKeys[0]?.writable) {
    throw new Error('Invalid transaction accounts')
  }
  const instructions = message.instructions.map((instruction) => {
    const program = staticKeys[instruction.programAddressIndex]
    if (!program) throw new Error('Invalid transaction program index')
    return {
      program: program.id,
      readonlyProgram: !program.signer && !program.writable,
      accounts: (instruction.accountIndices ?? []).map((index) => keyAt(index).id),
      data: Array.from(instruction.data ?? []),
    }
  })
  return { payer: staticKeys[0].id, accounts, instructions }
}

function isComputeBudgetAdjustment(instruction: ReturnType<typeof describeMessage>['instructions'][number]) {
  const { program, readonlyProgram, accounts, data } = instruction
  return (
    program === computeBudget &&
    readonlyProgram &&
    accounts.length === 0 &&
    ((data[0] === 2 && data.length === 5) || (data[0] === 3 && data.length === 9))
  )
}

export function reviewedMessageDifference(reviewed: Transaction, signed: Transaction): string | undefined {
  const before = describeMessage(reviewed.messageBytes)
  const after = describeMessage(signed.messageBytes)
  if (before.payer !== after.payer) return 'fee payer'

  const guards = new Set(
    after.instructions.filter(({ program, readonlyProgram, accounts, data }) => {
      const assertion = data[0] >= firstAssertion && data[0] <= lastAssertion
      const knownAccounts = accounts.length === 1 && before.accounts.has(accounts[0])
      // Phantom uses assertion 15 for a transaction-wide balance check; it has
      // no account metas. Lighthouse variants 0 and 1 are intentionally excluded.
      const payerBalanceAssertion = data[0] === 15 && accounts.length === 0
      return (
        program === lighthouse &&
        readonlyProgram &&
        data.length > 2 &&
        assertion &&
        (knownAccounts || payerBalanceAssertion)
      )
    }),
  )
  const reviewedSale = before.instructions.filter((instruction) => !isComputeBudgetAdjustment(instruction))
  const signedSale = after.instructions.filter(
    (instruction) => !isComputeBudgetAdjustment(instruction) && !guards.has(instruction),
  )
  if (JSON.stringify(reviewedSale) !== JSON.stringify(signedSale)) {
    const mismatch = signedSale.find(
      (instruction, index) => JSON.stringify(instruction) !== JSON.stringify(reviewedSale[index]),
    )
    return mismatch ? `instruction for ${mismatch.program}` : 'missing sale instruction'
  }

  for (const [id, key] of before.accounts) {
    const next = after.accounts.get(id)
    if (!next && id === computeBudget && before.instructions.some(isComputeBudgetAdjustment)) continue
    if (!next || key.signer !== next.signer || key.writable !== next.writable) return 'sale account or permissions'
  }
  for (const id of after.accounts.keys()) {
    if (before.accounts.has(id)) continue
    if (id === lighthouse && guards.size) continue
    if (id === computeBudget && after.instructions.some(isComputeBudgetAdjustment)) continue
    return 'additional account'
  }
}
