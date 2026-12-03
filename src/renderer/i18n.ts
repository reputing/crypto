/**
 * Languages. English is the source text: every string in the app IS its own key, so an untranslated string simply shows in English
 * and nothing can ever be blank. Shared components (page titles, field labels, the sidebar, common buttons) translate through
 * `t()`, so most screens switch language without per-screen work. Add a language by adding one entry to LANGS and one block to DICT.
 */
export const LANGS = [
  { id: 'en', label: 'English' }, { id: 'es', label: 'Español' }, { id: 'pt', label: 'Português' }, { id: 'tr', label: 'Türkçe' },
  { id: 'ru', label: 'Русский' }, { id: 'fr', label: 'Français' }, { id: 'de', label: 'Deutsch' }
] as const
export type Lang = (typeof LANGS)[number]['id']
export const isLang = (x: unknown): x is Lang => LANGS.some(l => l.id === x)
/** First supported language of the browser, else English. */
export const detectLang = (nav: readonly string[] = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : []): Lang => {
  for (const l of nav) { const c = String(l).slice(0, 2).toLowerCase(); if (isLang(c)) return c }
  return 'en'
}

type Block = Record<string, string>
// Order of each row: es | pt | tr | ru | fr | de
const ROWS: [string, string, string, string, string, string, string][] = [
  ['Portfolio', 'Cartera', 'Carteira', 'Portföy', 'Портфель', 'Portefeuille', 'Portfolio'],
  ['Assets', 'Activos', 'Ativos', 'Varlıklar', 'Активы', 'Actifs', 'Vermögenswerte'],
  ['All coins', 'Todas las monedas', 'Todas as moedas', 'Tüm coinler', 'Все монеты', 'Toutes les cryptos', 'Alle Coins'],
  ['Shop', 'Tienda', 'Loja', 'Mağaza', 'Магазин', 'Boutique', 'Shop'],
  ['Swap', 'Intercambiar', 'Trocar', 'Takas', 'Обмен', 'Échanger', 'Tauschen'],
  ['Cross-chain', 'Entre redes', 'Entre redes', 'Zincirler arası', 'Между сетями', 'Inter-chaînes', 'Chain-übergreifend'],
  ['Staking', 'Staking', 'Staking', 'Staking', 'Стейкинг', 'Staking', 'Staking'],
  ['Buy and sell', 'Comprar y vender', 'Comprar e vender', 'Al ve sat', 'Купить и продать', 'Acheter et vendre', 'Kaufen und verkaufen'],
  ['Gains and taxes', 'Ganancias e impuestos', 'Ganhos e impostos', 'Kazanç ve vergi', 'Прибыль и налоги', 'Gains et impôts', 'Gewinne und Steuern'],
  ['Sub-wallets', 'Subcarteras', 'Subcarteiras', 'Alt cüzdanlar', 'Субкошельки', 'Sous-portefeuilles', 'Unter-Wallets'],
  ['Watchlist', 'Lista de seguimiento', 'Lista de observação', 'İzleme listesi', 'Список наблюдения', 'Liste de suivi', 'Beobachtungsliste'],
  ['Activity', 'Actividad', 'Atividade', 'Etkinlik', 'Активность', 'Activité', 'Aktivität'],
  ['Connections', 'Conexiones', 'Conexões', 'Bağlantılar', 'Подключения', 'Connexions', 'Verbindungen'],
  ['Accounts', 'Cuentas', 'Contas', 'Hesaplar', 'Счета', 'Comptes', 'Konten'],
  ['Collectibles', 'Coleccionables', 'Colecionáveis', 'Koleksiyonlar', 'Коллекционные предметы', 'Objets de collection', 'Sammlerstücke'],
  ['People', 'Personas', 'Pessoas', 'Kişiler', 'Люди', 'Personnes', 'Personen'],
  ['Address book', 'Libreta de direcciones', 'Agenda de endereços', 'Adres defteri', 'Адресная книга', 'Carnet d’adresses', 'Adressbuch'],
  ['Customize', 'Personalizar', 'Personalizar', 'Özelleştir', 'Настройки вида', 'Personnaliser', 'Anpassen'],
  ['Security', 'Seguridad', 'Segurança', 'Güvenlik', 'Безопасность', 'Sécurité', 'Sicherheit'],
  ['Send', 'Enviar', 'Enviar', 'Gönder', 'Отправить', 'Envoyer', 'Senden'],
  ['Receive', 'Recibir', 'Receber', 'Al', 'Получить', 'Recevoir', 'Empfangen'],
  ['Unlock', 'Desbloquear', 'Desbloquear', 'Kilidi aç', 'Разблокировать', 'Déverrouiller', 'Entsperren'],
  ['Welcome back', 'Bienvenido de nuevo', 'Bem-vindo de volta', 'Tekrar hoş geldin', 'С возвращением', 'Bon retour', 'Willkommen zurück'],
  ['Password', 'Contraseña', 'Senha', 'Parola', 'Пароль', 'Mot de passe', 'Passwort'],
  ['Forgot password', 'Olvidé mi contraseña', 'Esqueci a senha', 'Parolamı unuttum', 'Забыли пароль', 'Mot de passe oublié', 'Passwort vergessen'],
  ['Cancel', 'Cancelar', 'Cancelar', 'İptal', 'Отмена', 'Annuler', 'Abbrechen'],
  ['Back', 'Atrás', 'Voltar', 'Geri', 'Назад', 'Retour', 'Zurück'],
  ['Done', 'Listo', 'Concluído', 'Bitti', 'Готово', 'Terminé', 'Fertig'],
  ['Copy', 'Copiar', 'Copiar', 'Kopyala', 'Копировать', 'Copier', 'Kopieren'],
  ['Copied', 'Copiado', 'Copiado', 'Kopyalandı', 'Скопировано', 'Copié', 'Kopiert'],
  ['Refresh', 'Actualizar', 'Atualizar', 'Yenile', 'Обновить', 'Actualiser', 'Aktualisieren'],
  ['Name', 'Nombre', 'Nome', 'Ad', 'Название', 'Nom', 'Name'],
  ['Network', 'Red', 'Rede', 'Ağ', 'Сеть', 'Réseau', 'Netzwerk'],
  ['Account', 'Cuenta', 'Conta', 'Hesap', 'Счёт', 'Compte', 'Konto'],
  ['Action', 'Acción', 'Ação', 'İşlem', 'Действие', 'Action', 'Aktion'],
  ['Coin', 'Moneda', 'Moeda', 'Coin', 'Монета', 'Crypto', 'Coin'],
  ['Chain', 'Cadena', 'Rede', 'Zincir', 'Сеть', 'Chaîne', 'Chain'],
  ['Address', 'Dirección', 'Endereço', 'Adres', 'Адрес', 'Adresse', 'Adresse'],
  ['Recipient address', 'Dirección del destinatario', 'Endereço do destinatário', 'Alıcı adresi', 'Адрес получателя', 'Adresse du destinataire', 'Empfängeradresse'],
  ['Recovery phrase', 'Frase de recuperación', 'Frase de recuperação', 'Kurtarma ifadesi', 'Фраза восстановления', 'Phrase de récupération', 'Wiederherstellungsphrase'],
  ['Wallet name', 'Nombre de la cartera', 'Nome da carteira', 'Cüzdan adı', 'Название кошелька', 'Nom du portefeuille', 'Wallet-Name'],
  ['Display name', 'Nombre visible', 'Nome de exibição', 'Görünen ad', 'Отображаемое имя', 'Nom affiché', 'Anzeigename'],
  ['Fiat currency', 'Moneda fiduciaria', 'Moeda fiduciária', 'Fiat para birimi', 'Фиатная валюта', 'Devise', 'Fiat-Währung'],
  ['Your password', 'Tu contraseña', 'Sua senha', 'Parolan', 'Ваш пароль', 'Votre mot de passe', 'Dein Passwort'],
  ['Current password', 'Contraseña actual', 'Senha atual', 'Mevcut parola', 'Текущий пароль', 'Mot de passe actuel', 'Aktuelles Passwort'],
  ['You sell', 'Vendes', 'Você vende', 'Sattığın', 'Вы продаёте', 'Vous vendez', 'Du verkaufst'],
  ['You receive', 'Recibes', 'Você recebe', 'Aldığın', 'Вы получаете', 'Vous recevez', 'Du erhältst'],
  ['From account', 'Desde la cuenta', 'Da conta', 'Hesaptan', 'Со счёта', 'Depuis le compte', 'Vom Konto'],
  ['Slippage tolerance', 'Tolerancia de deslizamiento', 'Tolerância de derrapagem', 'Kayma toleransı', 'Допуск проскальзывания', 'Tolérance de glissement', 'Slippage-Toleranz'],
  ['Network fee speed', 'Velocidad de la comisión', 'Velocidade da taxa', 'Ağ ücreti hızı', 'Скорость комиссии', 'Vitesse des frais', 'Gebührentempo'],
  ['Comment (optional)', 'Comentario (opcional)', 'Comentário (opcional)', 'Yorum (isteğe bağlı)', 'Комментарий (необязательно)', 'Commentaire (facultatif)', 'Kommentar (optional)'],
  ['Note (optional)', 'Nota (opcional)', 'Nota (opcional)', 'Not (isteğe bağlı)', 'Заметка (необязательно)', 'Note (facultatif)', 'Notiz (optional)'],
  ['Lock after (minutes of inactivity)', 'Bloquear tras (minutos de inactividad)', 'Bloquear após (minutos de inatividade)', 'Şu kadar hareketsizlikten sonra kilitle (dakika)', 'Блокировать через (минут бездействия)', 'Verrouiller après (minutes d’inactivité)', 'Sperren nach (Minuten Inaktivität)'],
  ['Limit (USD)', 'Límite (USD)', 'Limite (USD)', 'Limit (USD)', 'Лимит (USD)', 'Limite (USD)', 'Limit (USD)'],
  ['Wait (minutes)', 'Espera (minutos)', 'Espera (minutos)', 'Bekleme (dakika)', 'Ожидание (минут)', 'Attente (minutes)', 'Wartezeit (Minuten)'],
  ['Spending limit', 'Límite de gasto', 'Limite de gastos', 'Harcama limiti', 'Лимит расходов', 'Plafond de dépenses', 'Ausgabenlimit'],
  ['Duress wallet', 'Cartera de coacción', 'Carteira de coação', 'Zorlama cüzdanı', 'Кошелёк под принуждением', 'Portefeuille sous contrainte', 'Zwangs-Wallet'],
  ['Quick unlock', 'Desbloqueo rápido', 'Desbloqueio rápido', 'Hızlı kilit açma', 'Быстрая разблокировка', 'Déverrouillage rapide', 'Schnellentsperrung'],
  ['Wallets', 'Carteras', 'Carteiras', 'Cüzdanlar', 'Кошельки', 'Portefeuilles', 'Wallets'],
  ['Language', 'Idioma', 'Idioma', 'Dil', 'Язык', 'Langue', 'Sprache'],
  ['Get quote', 'Obtener cotización', 'Obter cotação', 'Teklif al', 'Получить котировку', 'Obtenir un devis', 'Angebot einholen'],
  ['Confirm swap', 'Confirmar intercambio', 'Confirmar troca', 'Takası onayla', 'Подтвердить обмен', 'Confirmer l’échange', 'Tausch bestätigen'],
  ['Save as CSV', 'Guardar como CSV', 'Salvar como CSV', 'CSV olarak kaydet', 'Сохранить как CSV', 'Enregistrer en CSV', 'Als CSV speichern'],
  ['Turn off', 'Desactivar', 'Desativar', 'Kapat', 'Выключить', 'Désactiver', 'Ausschalten'],
  ['Remove', 'Quitar', 'Remover', 'Kaldır', 'Удалить', 'Retirer', 'Entfernen'],
  ['Add alert', 'Añadir alerta', 'Adicionar alerta', 'Uyarı ekle', 'Добавить оповещение', 'Ajouter une alerte', 'Alarm hinzufügen'],
  ['Top up all', 'Recargar todo', 'Recarregar tudo', 'Hepsini doldur', 'Пополнить все', 'Tout recharger', 'Alle auffüllen'],
  ['Collect back', 'Recoger todo', 'Recolher tudo', 'Geri topla', 'Собрать обратно', 'Tout récupérer', 'Alles zurückholen'],
  ['Price alerts (in USD)', 'Alertas de precio (en USD)', 'Alertas de preço (em USD)', 'Fiyat uyarıları (USD)', 'Ценовые оповещения (USD)', 'Alertes de prix (en USD)', 'Preisalarme (in USD)'],
  ['Hide balance', 'Ocultar saldo', 'Ocultar saldo', 'Bakiyeyi gizle', 'Скрыть баланс', 'Masquer le solde', 'Guthaben ausblenden'],
  ['Recent transactions', 'Transacciones recientes', 'Transações recentes', 'Son işlemler', 'Последние операции', 'Transactions récentes', 'Letzte Transaktionen'],
  ['View all activity', 'Ver toda la actividad', 'Ver toda a atividade', 'Tüm etkinliği gör', 'Вся активность', 'Voir toute l’activité', 'Alle Aktivitäten'],
  ['Balance history', 'Historial de saldo', 'Histórico de saldo', 'Bakiye geçmişi', 'История баланса', 'Historique du solde', 'Guthabenverlauf'],
  ['Market price', 'Precio de mercado', 'Preço de mercado', 'Piyasa fiyatı', 'Рыночная цена', 'Prix du marché', 'Marktpreis'],
  ['Slippage tolerance', 'Tolerancia de deslizamiento', 'Tolerância de derrapagem', 'Kayma toleransı', 'Допуск проскальзывания', 'Tolérance de glissement', 'Slippage-Toleranz']
]
const IDX: Record<Exclude<Lang, 'en'>, number> = { es: 1, pt: 2, tr: 3, ru: 4, fr: 5, de: 6 }
const build = (l: Exclude<Lang, 'en'>): Block => Object.fromEntries(ROWS.map(r => [r[0], r[IDX[l]]]))
export const DICT: Record<Exclude<Lang, 'en'>, Block> = { es: build('es'), pt: build('pt'), tr: build('tr'), ru: build('ru'), fr: build('fr'), de: build('de') }

export const translate = (lang: Lang, s: string): string => (lang === 'en' ? s : DICT[lang][s] ?? s)
