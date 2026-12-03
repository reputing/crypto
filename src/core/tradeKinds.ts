// Dependency-free helpers shared with the renderer (the renderer must not pull in @ton/core or Buffer).
export type ItemKind = 'ton-username' | 'ton-domain' | 'ton-nft' | 'evm-nft'
export const itemFamily = (k: ItemKind): 'ton' | 'evm' => (k === 'evm-nft' ? 'evm' : 'ton')
export const netFamily = (net: string): 'ton' | 'evm' => (net === 'ton' ? 'ton' : 'evm')
