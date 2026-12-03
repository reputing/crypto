/** Typed channel allow-list. The renderer can only call these; there is no generic invoke. */
export const CHANNELS = [
  'status', 'beginCreate', 'finishCreate', 'previewImport', 'finishImport', 'unlock', 'lock',
  'accounts', 'addAccount', 'rename', 'reorder', 'reveal', 'changePassword', 'setIdleMinutes'
] as const
export type Channel = (typeof CHANNELS)[number]
