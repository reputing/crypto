import { describe, expect, it } from 'vitest'
import { DICT, LANGS, detectLang, translate } from '../src/renderer/i18n'

describe('languages', () => {
  it('every language covers the same strings, with no blanks and no leftover English where it must differ', () => {
    const keys = Object.keys(DICT.es)
    for (const l of LANGS.filter(x => x.id !== 'en')) { const d = DICT[l.id as keyof typeof DICT]; expect(Object.keys(d).sort(), l.id).toEqual([...keys].sort()); for (const k of keys) expect(d[k].trim().length, `${l.id}:${k}`).toBeGreaterThan(0) }
    for (const k of ['Send', 'Receive', 'Unlock', 'Portfolio']) { expect(DICT.ru[k]).not.toBe(k); expect(DICT.tr[k]).not.toBe(k) }
  })
  it('falls back to English for anything untranslated and detects the browser language', () => {
    expect(translate('es', 'Send')).toBe('Enviar'); expect(translate('es', 'A sentence nobody translated')).toBe('A sentence nobody translated'); expect(translate('en', 'Send')).toBe('Send')
    expect(detectLang(['pt-BR', 'en'])).toBe('pt'); expect(detectLang(['ja', 'tr-TR'])).toBe('tr'); expect(detectLang(['ja'])).toBe('en'); expect(detectLang([])).toBe('en')
  })
})
