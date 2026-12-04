/** The complete list of renderer-callable operations. There is no generic invoke. */
export const CHANNELS = [
  'appInfo', 'status', 'beginCreate', 'finishCreate', 'previewImport', 'finishImport', 'unlock', 'lock',
  'accounts', 'addAccount', 'rename', 'reorder', 'addWatch', 'reveal', 'changePassword', 'setIdleMinutes',
  'portfolio', 'history', 'marketHistory', 'activity', 'reconcile',
  'prepareSend', 'prepareReplace', 'txDetail', 'confirmSend', 'cancelSend', 'swapNetworks', 'swapTokens', 'swapQuote', 'swapConfirm', 'swapStatus', 'swapCancel', 'bridgeAssets', 'bridgeQuote', 'bridgeConfirm', 'bridgeStatus', 'bridgeCancel', 'earnOptions', 'resolveName', 'quickGet', 'quickOn', 'quickOff', 'quickUnlock', 'duressGet', 'duressOn', 'duressOff', 'walletList', 'walletBegin', 'walletFinish', 'walletImport', 'walletRemove', 'pnlReport', 'pnlExport', 'onrampInfo', 'onrampOpen',
  'portfolioCached', 'netHealth', 'exportAddresses', 'exportTransactions', 'revealKey', 'profileGet', 'profileSet', 'pickAvatar', 'pickBackground', 'saveBackground', 'getBackground', 'clearBackground',
  'contacts', 'contactSave', 'contactDelete', 'customTokens', 'customTokenAdd', 'customTokenRemove', 'rpcGet', 'rpcSet', 'backupExport', 'backupImport', 'tonPreview', 'tonImport', 'keyPreview', 'keyImport', 'removeAccount', 'networks', 'settingsGet', 'settingsSet', 'riskRate',
  'updateGet', 'updateCheck', 'updateDownload', 'updateInstall', 'updateAuto',
  'dappStatus', 'dappCreatePairing', 'dappResetPairing', 'dappSessions', 'dappDisconnect', 'dappPending', 'dappApprove', 'dappReject', 'showExtensionFolder',
  'securityGet', 'securitySet', 'heldList', 'heldCancel', 'panicGet', 'panicSet', 'panicNow', 'subList', 'subSave', 'subDelete', 'subView', 'subRun', 'accountBalances', 'copyText', 'nftList', 'nftImage', 'nftPrepare', 'peopleGet', 'peopleLookup', 'peopleSearch', 'peopleClaim', 'peopleUpdate', 'peopleRelease', 'peopleFollow', 'peopleUnfollow', 'peopleTrust', 'watchGet', 'watchAdd', 'watchDrop', 'alertAdd', 'alertDrop', 'watchQuotes', 'shopInfo', 'shopOpen',
  'winMinimize', 'winToggleMaximize', 'winClose', 'openExplorer'
] as const
export type Channel = (typeof CHANNELS)[number]
