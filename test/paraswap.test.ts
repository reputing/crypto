import { describe, expect, it } from 'vitest'
import { encodeFunctionData, getAddress, parseAbi } from 'viem'
import route from './fixtures/paraswap-price.json'
import built from './fixtures/paraswap-tx.json'
import { AUGUSTUS, NATIVE_TOKEN, verifySwapTx, type BuiltTx, type PriceRoute } from '../src/core/providers/paraswap'

const USER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'; const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const exp = { chainId: 1, user: USER, src: NATIVE_TOKEN, dest: USDC, fromAmount: 100000000000000000n, minOut: 156439410n, srcIsNative: true }
const tx = built as BuiltTx, r = route as unknown as PriceRoute

describe('swap calldata verification (captured live Velora/ParaSwap response)', () => {
  it('accepts the genuine response', () => { expect(verifySwapTx(tx, r, exp)).toEqual([]) })
  it('rejects a different target contract', () => { expect(verifySwapTx({ ...tx, to: '0x1111111111111111111111111111111111111111' }, r, exp).join()).toMatch(/swap contract/) })
  it('rejects extra attached value, wrong amount, wrong tokens and a too-low minimum', () => {
    expect(verifySwapTx({ ...tx, value: '200000000000000000' }, r, exp).join()).toMatch(/attached value/)
    expect(verifySwapTx(tx, r, { ...exp, fromAmount: 95000000000000000n }).join()).toMatch(/sell amount/)
    expect(verifySwapTx(tx, r, { ...exp, dest: '0xdAC17F958D2ee523a2206206994597C13D831ec7' }).join()).toMatch(/buy token/)
    expect(verifySwapTx(tx, r, { ...exp, minOut: 158_000_000n }).join()).toMatch(/minimum received/)
  })
  it('rejects proceeds sent to someone else and unknown call data', () => {
    const abi = parseAbi(['function swapExactAmountIn(address executor,(address srcToken,address destToken,uint256 fromAmount,uint256 toAmount,uint256 quotedAmount,bytes32 metadata,address beneficiary) swapData,uint256 partnerAndFee,bytes permit,bytes executorData) payable returns (uint256,uint256,uint256)'])
    const DEAD = getAddress('0x000000000000000000000000000000000000dead')
    const data = encodeFunctionData({ abi, functionName: 'swapExactAmountIn', args: [DEAD, { srcToken: NATIVE_TOKEN, destToken: USDC, fromAmount: exp.fromAmount, toAmount: exp.minOut, quotedAmount: 1n, metadata: `0x${'00'.repeat(32)}`, beneficiary: DEAD }, 0n, '0x', '0x'] })
    expect(verifySwapTx({ ...tx, data }, r, exp).join()).toMatch(/different address/)
    expect(verifySwapTx({ ...tx, data: '0xdeadbeef' }, r, exp).join()).toMatch(/not the expected swap call/)
  })
  it('the swap contract is the published Augustus v6.2 address', () => { expect(AUGUSTUS.toLowerCase()).toBe(r.contractAddress) })
})
