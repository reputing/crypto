/** The complete list of renderer-callable operations. There is no generic invoke. */
export const CHANNELS = [
  'appInfo', 'status', 'beginCreate', 'finishCreate', 'previewImport', 'finishImport', 'unlock', 'lock',
  'accounts', 'addAccount', 'rename', 'reorder', 'addWatch', 'reveal', 'changePassword', 'setIdleMinutes',
  'portfolio', 'history', 'marketHistory', 'activity', 'reconcile',
  'prepareSend', 'confirmSend', 'cancelSend',
  'dappStatus', 'dappCreatePairing', 'dappResetPairing', 'dappSessions', 'dappDisconnect', 'dappPending', 'dappApprove', 'dappReject', 'showExtensionFolder',
  'winMinimize', 'winToggleMaximize', 'winClose', 'openExplorer'
] as const
export type Channel = (typeof CHANNELS)[number]
