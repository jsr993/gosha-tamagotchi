// Только публичные значения из Connect → Project URL и Publishable key.
// Не вставляй сюда токен бота, client secret, пароль базы или service_role.
// На этом компьютере (npm start) приложение работает с локальной базой, на сайте — с Supabase.
window.petConfig = ['127.0.0.1', 'localhost'].includes(location.hostname)
  ? { url: '', publishableKey: '' }
  : { url: 'https://clnsdysixmtxkkraxqll.supabase.co', publishableKey: 'sb_publishable_0htiOJMlM4bJjd73fIHiuQ_U8s_QEvK', telegramBotId: 9259410416 };
