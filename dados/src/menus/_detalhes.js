/*
 * ============================================================
 * 🌸 KYARA • DETALHES DO MENU
 *
 * Um único lugar que monta as informações mostradas em todos
 * os menus: data, horário, ping, tempo online, memória e
 * prefixo. Assim o visual fica igual em todo o bot.
 * ============================================================
 */

const TIME_ZONE = process.env.KYARA_TIMEZONE || 'America/Sao_Paulo';

function nowParts() {
  const now = new Date();

  let data;
  let hora;
  let hour;

  try {
    data = now.toLocaleDateString('pt-BR', { timeZone: TIME_ZONE });

    hora = now.toLocaleTimeString('pt-BR', {
      timeZone: TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });

    hour = Number(hora.split(':')[0]);
  } catch {
    data = now.toLocaleDateString('pt-BR');
    hora = now.toLocaleTimeString('pt-BR');
    hour = now.getHours();
  }

  return { data, hora, hour };
}

export function saudacao() {
  const { hour } = nowParts();

  if (hour >= 5 && hour < 12) return 'Bom dia';
  if (hour >= 12 && hour < 18) return 'Boa tarde';

  return 'Boa noite';
}

export function tempoOnline() {
  const total = Math.floor(process.uptime());

  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;

  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;

  return `${s}s`;
}

export function memoriaUsada() {
  return (process.memoryUsage().rss / 1024 / 1024).toFixed(1) + ' MB';
}

function timestampToMs(value) {
  if (value == null) return 0;

  if (typeof value === 'object') {
    if (typeof value.toNumber === 'function') return value.toNumber() * 1000;
    if (typeof value.low === 'number') return value.low * 1000;

    return 0;
  }

  const n = Number(value);

  return Number.isFinite(n) ? n * 1000 : 0;
}

/**
 * Chamado a cada mensagem recebida: guarda o ping (tempo entre
 * o envio da mensagem e a chegada no bot) e o prefixo atual.
 */
export function registrarPing(info, prefix) {
  try {
    const sent = timestampToMs(info?.messageTimestamp);

    if (sent > 0) {
      const diff = Date.now() - sent;

      /* Ignora mensagens antigas entregues depois (bot estava off). */
      if (diff >= 0 && diff < 60000) {
        globalThis.__KYARA_PING_MS = diff;
      }
    }

    if (prefix) globalThis.__KYARA_PREFIX = String(prefix);
  } catch {}
}

export function pingAtual() {
  const ms = Number(globalThis.__KYARA_PING_MS);

  if (!Number.isFinite(ms)) return 'calculando...';

  const emoji = ms <= 2000 ? '🟢' : ms <= 5000 ? '🟡' : '🔴';

  return `${emoji} ${(ms / 1000).toFixed(3)}s`;
}

/**
 * Linhas de detalhes, já com a borda escolhida.
 *
 * @param {{ borda?: string, prefix?: string, completo?: boolean }} options
 * @returns {string[]}
 */
export function blocoDetalhes({
  borda = '┃',
  prefix,
  completo = false
} = {}) {
  const { data, hora } = nowParts();
  const b = borda ? borda + ' ' : '';

  const linhas = [
    `${b}📅 Data: ${data}`,
    `${b}⏰ Horário: ${hora}`,
    `${b}🏓 Ping: ${pingAtual()}`
  ];

  if (completo) {
    const usedPrefix = prefix || globalThis.__KYARA_PREFIX;

    linhas.push(
      `${b}⚡ Online: ${tempoOnline()}`,
      `${b}🧠 RAM: ${memoriaUsada()}`
    );

    if (usedPrefix) linhas.push(`${b}🔧 Prefixo: ${usedPrefix}`);
  }

  return linhas;
}

/**
 * Coloca os detalhes dentro de um cabeçalho de menu já pronto,
 * logo antes da última linha (a borda de baixo).
 */
export function cabecalhoComDetalhes(header, borda = '┊') {
  const texto = String(header || '');

  if (!texto || texto.includes('⏰ Horário:')) return texto;

  const linhas = texto.split('\n');
  const detalhes = blocoDetalhes({ borda, completo: true });

  if (linhas.length < 2) {
    return [texto, ...detalhes].join('\n');
  }

  const ultima = linhas.pop();

  return [...linhas, ...detalhes, ultima].join('\n');
}
