import { describe, expect, it } from 'vitest'
import { classifyName, resolveName, type NamePorts } from '../src/core/providers/names'

const ports: NamePorts = {
  ens: async n => (n === 'vitalik.eth' ? '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045' : n === 'bad.eth' ? '0x123' : null),
  tonDns: async n => (n === 'foundation.ton' ? '0:83dfd552e63729b472fcbcc8c45ebcc6691702558b68ec7527e1ba403a0f31a8' : null)
}
describe('name lookups', () => {
  it('classifies names and rejects everything else', () => {
    expect(classifyName('Vitalik.ETH')).toEqual({ kind: 'ens', name: 'vitalik.eth' }); expect(classifyName('@Alice_01')).toEqual({ kind: 'tme', name: 'alice_01.t.me' })
    expect(classifyName('foundation.ton')?.kind).toBe('ton'); expect(classifyName('0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045')).toBeNull(); expect(classifyName('hello world.eth')).toBeNull(); expect(classifyName('')).toBeNull()
  })
  it('returns a validated address in the right family, with a clear error for missing or malformed results', async () => {
    expect((await resolveName('vitalik.eth', ports))).toMatchObject({ family: 'evm', address: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045' })
    const t = await resolveName('foundation.ton', ports); expect(t.family).toBe('ton'); expect(t.address).toMatch(/^UQ/)
    await expect(resolveName('nobody.eth', ports)).rejects.toThrow(/does not point/); await expect(resolveName('@somebody', ports)).rejects.toThrow(/no wallet address linked/); await expect(resolveName('bad.eth', ports)).rejects.toThrow(/invalid address/)
  })
})
