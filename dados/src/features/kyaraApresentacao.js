// 🙋 KYARA APRESENTAÇÃO
// Quando entram pessoas novas no grupo, a Kyara marca todas, manda um áudio
// pedindo a apresentação (idade, foto em visualização única e cidade) e dá
// 10 minutos. Quem entrou e não se apresentou é removido; quem se apresentou fica.
//
// Comando (admins): apresentacao on|off

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ESTADO_FILE = path.resolve(__dirname, '..', '..', 'database', 'apresentacao.json');
const AUDIO_APRESENTACAO = path.resolve(__dirname, '..', '..', 'midias', 'interacao', 'apresentacao.ogg');

export const PRAZO_APRESENTACAO_MS = 10 * 60 * 1000;
const ESPERA_ANUNCIO_MS = 20 * 1000; // junta quem entra quase ao mesmo tempo em um aviso só
export const TEXTO_APRESENTACAO =
  'Se apresentem agora com *idade*, *foto em visualização única* e *cidade* onde vocês moram.\n' +
  '⏰ Lhes dou *10 minutos*. Quem não se apresentar será removido do grupo.';

const numeroDe = (jid) => String(jid || '').split('@')[0].split(':')[0];

/* ───────────────────────────── Regras puras ───────────────────────────── */

/** Todos os números (telefone e LID) que identificam um participante. */
export function idsDoParticipante(p) {
  const brutos = typeof p === 'string' ? [p] : [p?.id, p?.jid, p?.lid, p?.phoneNumber, p?.pn];
  return [...new Set(brutos.map(numeroDe).filter(Boolean))];
}

const EMBRULHOS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage'];
function desembrulhar(message) {
  let atual = message || {};
  for (let i = 0; i < 6; i += 1) {
    const chave = EMBRULHOS.find((nome) => atual?.[nome]?.message);
    if (!chave) break;
    atual = atual[chave].message;
  }
  return atual || {};
}

/** A mensagem tem uma foto (normal ou de visualização única)? */
export function temFoto(message) {
  const c = desembrulhar(message);
  return !!(c.imageMessage || c.videoMessage);
}

/** Texto e legenda da mensagem. */
export function textoDaMensagem(message) {
  const c = desembrulhar(message);
  return String(c.conversation || c.extendedTextMessage?.text || c.imageMessage?.caption || c.videoMessage?.caption || '');
}

/** O texto informa uma idade (número de 10 a 99)? */
export function temIdade(texto) {
  return /(?:^|\D)(?:1\d|[2-9]\d)(?!\d)/.test(String(texto || ''));
}

/** Só conta como apresentado quem mandou foto e idade. */
export function seApresentou(pessoa) {
  return !!(pessoa?.foto && pessoa?.idade);
}

/** Separa quem fica e quem sai quando o prazo acaba. */
export function conferirApresentacoes(pendentes, agora = Date.now()) {
  const vencidos = (pendentes || []).filter((p) => p.limite && p.limite <= agora);
  return {
    ficam: vencidos.filter(seApresentou),
    saem: vencidos.filter((p) => !seApresentou(p)),
    aguardando: (pendentes || []).filter((p) => !p.limite || p.limite > agora)
  };
}

/* ───────────────────────────── Estado ───────────────────────────── */

let estado = null;
function lerEstado() {
  if (estado) return estado;
  try { estado = JSON.parse(fs.readFileSync(ESTADO_FILE, 'utf8')); } catch { estado = {}; }
  if (!estado.grupos || typeof estado.grupos !== 'object') estado.grupos = {};
  return estado;
}
function salvarEstado() {
  try {
    fs.mkdirSync(path.dirname(ESTADO_FILE), { recursive: true });
    fs.writeFileSync(ESTADO_FILE, JSON.stringify(estado, null, 2));
  } catch (e) { console.error('[APRESENTAÇÃO] Erro ao salvar:', e?.message || e); }
}
function grupoEstado(grupo) {
  const st = lerEstado();
  st.grupos[grupo] = st.grupos[grupo] || { ativo: true, pendentes: [] };
  if (!Array.isArray(st.grupos[grupo].pendentes)) st.grupos[grupo].pendentes = [];
  return st.grupos[grupo];
}
export function apresentacaoLigada(grupo) { return grupoEstado(grupo).ativo !== false; }

/* ───────────────────────────── Entrada no grupo ───────────────────────────── */

const anunciosAgendados = new Map();
let conferenteIniciado = false;

/** Chamado quando o WhatsApp avisa que alguém entrou no grupo. */
export function registrarEntradasNoGrupo(sock, evento) {
  try {
    const grupo = evento?.id || evento?.jid;
    if (!grupo || evento?.action !== 'add' || !evento.participants?.length) return;
    global.kyaraApresentacaoSock = sock;
    iniciarConferente();
    if (!apresentacaoLigada(grupo)) return;

    const bot = [sock?.user?.id, sock?.user?.lid].map(numeroDe).filter(Boolean);
    const g = grupoEstado(grupo);
    for (const p of evento.participants) {
      const ids = idsDoParticipante(p);
      const jid = typeof p === 'string' ? p : (p?.id || p?.jid || p?.lid);
      if (!jid || !ids.length || ids.some((id) => bot.includes(id))) continue;
      g.pendentes = g.pendentes.filter((x) => !x.ids.some((id) => ids.includes(id)));
      g.pendentes.push({ jid, ids, foto: false, idade: false, limite: null, entrou: Date.now() });
    }
    salvarEstado();

    clearTimeout(anunciosAgendados.get(grupo));
    anunciosAgendados.set(grupo, setTimeout(() => {
      anunciosAgendados.delete(grupo);
      anunciar(grupo).catch((e) => console.error('[APRESENTAÇÃO] Aviso:', e?.message || e));
    }, ESPERA_ANUNCIO_MS));
  } catch (e) {
    console.error('[APRESENTAÇÃO] Entrada:', e?.message || e);
  }
}

async function anunciar(grupo) {
  const sock = global.kyaraApresentacaoSock;
  const g = grupoEstado(grupo);
  const novos = g.pendentes.filter((p) => !p.limite);
  if (!sock || !novos.length) return;

  // Junta telefone e LID de cada pessoa, para reconhecer a mensagem dela de qualquer jeito.
  const meta = await sock.groupMetadata(grupo).catch(() => null);
  for (const p of novos) {
    const membro = (meta?.participants || []).find((m) => idsDoParticipante(m).some((id) => p.ids.includes(id)));
    if (membro) p.ids = [...new Set([...p.ids, ...idsDoParticipante(membro)])];
    p.limite = Date.now() + PRAZO_APRESENTACAO_MS;
  }
  salvarEstado();

  const mentions = novos.map((p) => p.jid);
  await sock.sendMessage(grupo, {
    text: `🙋 ${mentions.map((j) => `@${numeroDe(j)}`).join(' ')}\n\n${TEXTO_APRESENTACAO}`,
    mentions
  });
  if (fs.existsSync(AUDIO_APRESENTACAO)) {
    await sock.sendMessage(grupo, {
      audio: fs.readFileSync(AUDIO_APRESENTACAO), mimetype: 'audio/ogg; codecs=opus', ptt: true,
      mentions, contextInfo: { mentionedJid: mentions }
    });
  }
}

/* ───────────────────────── Cada mensagem do grupo ───────────────────────── */

/** Anota a apresentação de quem acabou de entrar. */
export function handleKyaraApresentacao({ sock, info, from, sender, isGroup, body }) {
  if (!isGroup || !info?.message || info.key?.fromMe) return;
  global.kyaraApresentacaoSock = sock;
  iniciarConferente();
  const g = lerEstado().grupos[from];
  if (!g?.pendentes?.length) return;

  const k = info.key || {};
  const ids = [sender, k.participant, k.participantAlt, k.participantPn, k.participantLid].map(numeroDe).filter(Boolean);
  const pessoa = g.pendentes.find((p) => p.ids.some((id) => ids.includes(id)));
  if (!pessoa) return;

  const texto = `${textoDaMensagem(info.message)} ${body || ''}`;
  const antes = seApresentou(pessoa);
  if (temFoto(info.message)) pessoa.foto = true;
  if (temIdade(texto)) pessoa.idade = true;
  if (!antes && seApresentou(pessoa)) {
    sock.sendMessage(from, { react: { text: '✅', key: info.key } }).catch(() => {});
  }
  salvarEstado();
}

/* ───────────────────────────── Fim do prazo ───────────────────────────── */

async function conferirGrupo(sock, grupo) {
  const g = grupoEstado(grupo);
  const { ficam, saem, aguardando } = conferirApresentacoes(g.pendentes);
  if (!ficam.length && !saem.length) return;
  g.pendentes = aguardando;
  salvarEstado();
  if (!saem.length || g.ativo === false) return;

  const meta = await sock.groupMetadata(grupo).catch(() => null);
  if (!meta) return;
  const bot = [sock?.user?.id, sock?.user?.lid].map(numeroDe).filter(Boolean);
  const membroDe = (p) => meta.participants.find((m) => idsDoParticipante(m).some((id) => p.ids.includes(id)));
  const botEhAdmin = meta.participants.some((m) => m.admin && idsDoParticipante(m).some((id) => bot.includes(id)));

  // Só remove quem ainda está no grupo e não é administrador.
  const remover = saem.map(membroDe).filter((m) => m && !m.admin).map((m) => m.id);
  if (!remover.length) return;
  const marcas = remover.map((j) => `@${numeroDe(j)}`).join(' ');

  if (!botEhAdmin) {
    await sock.sendMessage(grupo, {
      text: `⏰ Tempo esgotado! ${marcas} não se apresentaram.\nPreciso ser administradora para remover.`,
      mentions: remover
    });
    return;
  }
  await sock.sendMessage(grupo, {
    text: `⏰ Tempo esgotado! Removendo quem não se apresentou: ${marcas}`,
    mentions: remover
  });
  for (const jid of remover) {
    try { await sock.groupParticipantsUpdate(grupo, [jid], 'remove'); }
    catch (e) { console.warn('[APRESENTAÇÃO] Não consegui remover:', numeroDe(jid), e?.message || e); }
    await new Promise((r) => setTimeout(r, 1500));
  }
  console.log(`[APRESENTAÇÃO] ${remover.length} removido(s) em ${grupo}; ${ficam.length} se apresentaram.`);
}

function iniciarConferente() {
  if (conferenteIniciado) return;
  conferenteIniciado = true;
  setInterval(async () => {
    const sock = global.kyaraApresentacaoSock;
    if (!sock) return;
    for (const grupo of Object.keys(lerEstado().grupos)) {
      try { await conferirGrupo(sock, grupo); }
      catch (e) { console.error('[APRESENTAÇÃO] Conferência:', grupo, e?.message || e); }
    }
  }, 30 * 1000).unref?.();
}

/* ───────────────────────────── Comando ───────────────────────────── */

export function ehComandoApresentacao(command) {
  return ['apresentacao', 'apresentação'].includes(String(command || '').toLowerCase());
}
export async function handleComandoApresentacao({ from, q, isGroup, isGroupAdmin, isOwner, reply }) {
  if (!isGroup) return reply('Esse comando é só para grupos.');
  if (!isGroupAdmin && !isOwner) return reply('Só admins podem usar esse comando.');
  const op = String(q || '').trim().toLowerCase();
  const g = grupoEstado(from);
  if (op === 'on' || op === 'off') {
    g.ativo = op === 'on';
    if (!g.ativo) g.pendentes = [];
    salvarEstado();
    return reply(`🙋 Apresentação obrigatória ${g.ativo ? 'ligada' : 'desligada'} neste grupo.`);
  }
  return reply(`🙋 Apresentação obrigatória: ${g.ativo !== false ? 'ligada' : 'desligada'}\nUse: apresentacao on | apresentacao off\n(quem entra tem 10 minutos para mandar idade, foto e cidade, senão é removido)`);
}
