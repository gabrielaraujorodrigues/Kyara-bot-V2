// 🙋 KYARA APRESENTAÇÃO
// Quando entram pessoas novas no grupo, a Kyara marca todas, manda um áudio
// pedindo a apresentação (foto, nome, idade e cidade) e dá 10 minutos.
// Quem entrou e não se apresentou é removido; quem se apresentou fica.
//
// - Foto normal: a Kyara abre a foto. Desenho/anime remove na hora; foto que
//   não mostra uma pessoa não conta (a pessoa pode mandar outra).
// - Foto em visualização única: o WhatsApp não entrega o conteúdo para bots.
//   A Kyara percebe que a foto foi enviada e isso já basta: a pessoa fica
//   apresentada sem precisar escrever nada (ver VISU_UNICA_FECHADA).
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
  'Se apresentem agora com *uma foto sua em visualização única* (só ela já basta) ou com uma foto normal e *nome*, *idade* e *cidade* escritos.\n' +
  '🚫 Foto de anime, desenho ou da internet não vale.\n' +
  '⏰ Lhes dou *10 minutos*. Quem não se apresentar será removido do grupo.';

// O que fazer com a foto em visualização única que o bot não consegue abrir:
//  'pedir-texto'  → conta a foto e pede nome, idade e cidade escritos no grupo
//  'aceitar'      → considera a pessoa apresentada só por mandar a foto (em uso)
//  'foto-normal'  → não conta; pede uma foto comum para poder conferir
export const VISU_UNICA_FECHADA = 'aceitar';

const TAMANHO_MAXIMO_FOTO = 20 * 1024 * 1024;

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

/** A foto da mensagem (normal ou de visualização única), ou null. */
export function fotoDaMensagem(message) {
  return desembrulhar(message).imageMessage || null;
}

/** A foto veio em visualização única? */
export function ehVisuUnica(message) {
  let atual = message || {};
  for (let i = 0; i < 6; i += 1) {
    const chave = EMBRULHOS.find((nome) => atual?.[nome]?.message);
    if (!chave) break;
    if (chave.startsWith('viewOnce')) return !!atual[chave].message?.imageMessage || ehVisuUnica(atual[chave].message);
    atual = atual[chave].message;
  }
  return !!atual?.imageMessage?.viewOnce;
}

/** A mensagem tem uma foto (normal ou de visualização única)? */
export function temFoto(message) {
  return !!fotoDaMensagem(message);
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

// Palavras que não são nome nem cidade.
const PALAVRAS_VAZIAS = new Set(('tenho anos ano idade sou de do da dos das moro morando em e nome cidade meu minha me chamo ' +
  'oi ola oie opa gente pessoal galera bom dia boa tarde noite prazer eh sao no na aqui tudo bem com um uma que pra para ' +
  'foto apresentacao apresentar apresento estado solteiro solteira casado casada homem mulher kkk kk rs').split(' '));

/** Palavras do texto que podem ser nome ou cidade. */
export function palavrasDeNomeECidade(texto) {
  return [...new Set(String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z\s]/g, ' ').split(/\s+/)
    .filter((p) => p.length >= 2 && !PALAVRAS_VAZIAS.has(p)))];
}

/** O texto traz nome e cidade? (pelo menos duas palavras além da idade) */
export function temNomeECidade(palavras) {
  return (palavras || []).length >= 2;
}

/**
 * Conta como apresentado quem mandou uma foto em visualização única (só ela
 * já basta) ou quem mandou foto normal, idade, nome e cidade.
 */
export function seApresentou(pessoa) {
  if (pessoa?.visuUnica) return true;
  return !!(pessoa?.foto && pessoa?.idade && temNomeECidade(pessoa?.palavras));
}

/** O que ainda falta na apresentação, em palavras. */
export function oQueFalta(pessoa) {
  const falta = [];
  if (pessoa?.visuUnica) return falta;
  if (!pessoa?.foto) falta.push('uma foto sua');
  if (!temNomeECidade(pessoa?.palavras)) falta.push('nome e cidade');
  if (!pessoa?.idade) falta.push('idade');
  return falta;
}

/**
 * Lê o aviso bruto do WhatsApp e diz se é uma foto em visualização única
 * que o bot não pode abrir. Devolve { grupo, ids, id } ou null.
 */
export function visuUnicaFechadaDoNo(node) {
  if (node?.tag !== 'message' || !Array.isArray(node.content)) return null;
  const fechada = node.content.some((filho) => filho?.tag === 'unavailable' && /view_once/i.test(String(filho?.attrs?.type || '')));
  if (!fechada) return null;
  const a = node.attrs || {};
  const grupo = String(a.from || '');
  if (!grupo.endsWith('@g.us')) return null;
  const ids = [...new Set([a.participant, a.participant_pn, a.participant_lid].map(numeroDe).filter(Boolean))];
  return ids.length ? { grupo, ids, id: String(a.id || '') } : null;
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
      g.pendentes.push({ jid, ids, foto: false, idade: false, palavras: [], limite: null, entrou: Date.now() });
    }
    salvarEstado();
    // Já junta telefone e LID, para reconhecer quem se apresenta antes do aviso sair.
    completarIds(sock, grupo).catch(() => {});

    clearTimeout(anunciosAgendados.get(grupo));
    anunciosAgendados.set(grupo, setTimeout(() => {
      anunciosAgendados.delete(grupo);
      anunciar(grupo).catch((e) => console.error('[APRESENTAÇÃO] Aviso:', e?.message || e));
    }, ESPERA_ANUNCIO_MS));
  } catch (e) {
    console.error('[APRESENTAÇÃO] Entrada:', e?.message || e);
  }
}

// Junta telefone e LID de cada pessoa, para reconhecer a mensagem dela de qualquer jeito.
async function completarIds(sock, grupo) {
  const g = grupoEstado(grupo);
  if (!g.pendentes.length) return;
  const meta = await sock.groupMetadata(grupo).catch(() => null);
  for (const p of g.pendentes) {
    const membro = (meta?.participants || []).find((m) => idsDoParticipante(m).some((id) => p.ids.includes(id)));
    if (membro) p.ids = [...new Set([...p.ids, ...idsDoParticipante(membro)])];
  }
  salvarEstado();
}

async function anunciar(grupo) {
  const sock = global.kyaraApresentacaoSock;
  const g = grupoEstado(grupo);
  const novos = g.pendentes.filter((p) => !p.limite);
  if (!sock || !novos.length) return;

  await completarIds(sock, grupo);
  for (const p of novos) p.limite = Date.now() + PRAZO_APRESENTACAO_MS;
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

async function baixarFoto(midia) {
  const { downloadContentFromMessage } = await import('baileys');
  const stream = await downloadContentFromMessage(midia, 'image');
  const partes = [];
  let total = 0;
  for await (const parte of stream) {
    total += parte.length;
    if (total > TAMANHO_MAXIMO_FOTO) throw new Error('foto grande demais');
    partes.push(parte);
  }
  return Buffer.concat(partes);
}

function pendenteDe(grupo, ids) {
  const g = lerEstado().grupos[grupo];
  if (!g?.pendentes?.length) return null;
  return g.pendentes.find((p) => p.ids.some((id) => ids.includes(id))) || null;
}

async function botEhAdminDoGrupo(sock, grupo) {
  const meta = await sock.groupMetadata(grupo).catch(() => null);
  const bot = [sock?.user?.id, sock?.user?.lid].map(numeroDe).filter(Boolean);
  return !!meta?.participants?.some((m) => m.admin && idsDoParticipante(m).some((id) => bot.includes(id)));
}

async function avisarOQueFalta(sock, grupo, pessoa, inicio, quoted) {
  const falta = oQueFalta(pessoa);
  if (!falta.length) return;
  await sock.sendMessage(grupo, {
    text: `${inicio} @${numeroDe(pessoa.jid)}\nPara concluir a apresentação, falta: *${falta.join(', ')}*.\nEscreva aqui no grupo antes do prazo acabar.`,
    mentions: [pessoa.jid]
  }, quoted ? { quoted } : undefined).catch(() => {});
}

async function concluirSePronto(sock, grupo, pessoa, antes, key) {
  salvarEstado();
  if (antes || !seApresentou(pessoa)) return;
  if (key) await sock.sendMessage(grupo, { react: { text: '✅', key } }).catch(() => {});
  await sock.sendMessage(grupo, {
    text: `✅ @${numeroDe(pessoa.jid)} apresentação completa. Seja bem-vindo(a)!`,
    mentions: [pessoa.jid]
  }).catch(() => {});
}

/** Anota a apresentação de quem acabou de entrar. */
export async function handleKyaraApresentacao({ sock, info, from, sender, isGroup, body }) {
  try {
    if (!isGroup || !info?.message || info.key?.fromMe) return;
    global.kyaraApresentacaoSock = sock;
    iniciarConferente();

    const k = info.key || {};
    const ids = [sender, k.participant, k.participantAlt, k.participantPn, k.participantLid].map(numeroDe).filter(Boolean);
    const pessoa = pendenteDe(from, ids);
    if (!pessoa) return;

    const antes = seApresentou(pessoa);
    const texto = `${textoDaMensagem(info.message)} ${body || ''}`;
    if (temIdade(texto)) pessoa.idade = true;
    pessoa.palavras = [...new Set([...(pessoa.palavras || []), ...palavrasDeNomeECidade(texto)])].slice(0, 12);

    const foto = fotoDaMensagem(info.message);
    if (foto && !pessoa.foto) {
      let tipo = 'humano';
      try {
        const { classificarFoto } = await import('./kyaraVisao.js');
        tipo = (await classificarFoto(await baixarFoto(foto))).tipo;
      } catch (e) {
        // Sem conseguir analisar, a foto é aceita: ninguém é removido por falha do bot.
        console.warn('[APRESENTAÇÃO] Não consegui analisar a foto:', String(e?.message || e).slice(0, 150));
      }

      if (tipo === 'desenho') {
        await removerPorFotoFalsa(sock, from, pessoa, info);
        return;
      }
      const unica = ehVisuUnica(info.message);
      if (unica && VISU_UNICA_FECHADA === 'aceitar') {
        // Visualização única que o bot conseguiu abrir: só a foto já basta.
        pessoa.foto = true;
        pessoa.visuUnica = true;
        await concluirSePronto(sock, from, pessoa, antes, info.key);
        return;
      }
      if (tipo === 'outro') {
        salvarEstado();
        await sock.sendMessage(from, {
          text: `🚫 @${numeroDe(pessoa.jid)} essa foto não mostra uma pessoa. Mande *uma foto sua* antes do prazo acabar.`,
          mentions: [pessoa.jid]
        }, { quoted: info }).catch(() => {});
        return;
      }
      pessoa.foto = true;
      if (!seApresentou(pessoa)) await avisarOQueFalta(sock, from, pessoa, '📸 Foto recebida,', info);
    }

    await concluirSePronto(sock, from, pessoa, antes, info.key);
  } catch (e) {
    console.error('[APRESENTAÇÃO] Mensagem:', e?.message || e);
  }
}

async function removerPorFotoFalsa(sock, grupo, pessoa, info) {
  const g = grupoEstado(grupo);
  g.pendentes = g.pendentes.filter((p) => p !== pessoa);
  salvarEstado();

  const meta = await sock.groupMetadata(grupo).catch(() => null);
  const membro = meta?.participants?.find((m) => idsDoParticipante(m).some((id) => pessoa.ids.includes(id)));
  if (membro?.admin) return;
  const jid = membro?.id || pessoa.jid;

  await sock.sendMessage(grupo, { delete: info.key }).catch(() => {});
  if (!(await botEhAdminDoGrupo(sock, grupo))) {
    await sock.sendMessage(grupo, {
      text: `🚫 @${numeroDe(jid)} mandou foto de desenho/anime na apresentação.\nPreciso ser administradora para remover.`,
      mentions: [jid]
    }).catch(() => {});
    return;
  }
  await sock.sendMessage(grupo, {
    text: `🚫 @${numeroDe(jid)} mandou foto de desenho/anime em vez de uma foto de verdade. Removendo do grupo.`,
    mentions: [jid]
  }).catch(() => {});
  try { await sock.groupParticipantsUpdate(grupo, [jid], 'remove'); }
  catch (e) { console.warn('[APRESENTAÇÃO] Não consegui remover:', numeroDe(jid), e?.message || e); }
}

/* ─────────────── Foto em visualização única que o bot não abre ─────────────── */

const visuUnicasVistas = new Set();

/**
 * Chamado quando chega uma foto em visualização única sem conteúdo
 * (o WhatsApp não entrega esse tipo de mídia para bots).
 */
export async function registrarVisuUnicaFechada(sock, grupo, ids, key) {
  try {
    const numeros = (ids || []).map(numeroDe).filter(Boolean);
    if (!grupo || !numeros.length) return;
    const pessoa = pendenteDe(grupo, numeros);
    if (!pessoa) return;

    const idMsg = `${grupo}:${key?.id || ''}`;
    if (key?.id) {
      if (visuUnicasVistas.has(idMsg)) return;
      visuUnicasVistas.add(idMsg);
      if (visuUnicasVistas.size > 500) visuUnicasVistas.delete(visuUnicasVistas.values().next().value);
    }
    global.kyaraApresentacaoSock = sock;
    iniciarConferente();

    const antes = seApresentou(pessoa);
    if (VISU_UNICA_FECHADA === 'foto-normal') {
      if (pessoa.foto) return;
      await sock.sendMessage(grupo, {
        text: `📸 @${numeroDe(pessoa.jid)} não consigo abrir foto em visualização única.\nMande *uma foto sua normal* com nome, idade e cidade na legenda, antes do prazo acabar.`,
        mentions: [pessoa.jid]
      }).catch(() => {});
      return;
    }

    pessoa.foto = true;
    if (VISU_UNICA_FECHADA === 'aceitar') {
      pessoa.visuUnica = true;
    } else if (!seApresentou(pessoa)) {
      await avisarOQueFalta(sock, grupo, pessoa, '📸 Recebi sua foto em visualização única,');
    }
    await concluirSePronto(sock, grupo, pessoa, antes, key?.id && key?.remoteJid ? key : null);
  } catch (e) {
    console.error('[APRESENTAÇÃO] Visualização única:', e?.message || e);
  }
}

/** Liga o aviso bruto do WhatsApp (pega a visualização única mesmo sem conteúdo). */
export function observarVisuUnica(sock) {
  try {
    if (!sock?.ws?.on || sock.__kyaraVisuUnica) return;
    sock.__kyaraVisuUnica = true;
    global.kyaraApresentacaoSock = sock;
    iniciarConferente();
    sock.ws.on('CB:message', (node) => {
      const achado = visuUnicaFechadaDoNo(node);
      if (!achado) return;
      registrarVisuUnicaFechada(sock, achado.grupo, achado.ids, {
        remoteJid: achado.grupo, id: achado.id, fromMe: false, participant: node.attrs?.participant
      });
    });
  } catch (e) {
    console.error('[APRESENTAÇÃO] Observador:', e?.message || e);
  }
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
  return reply(`🙋 Apresentação obrigatória: ${g.ativo !== false ? 'ligada' : 'desligada'}\nUse: apresentacao on | apresentacao off\n(quem entra tem 10 minutos para mandar foto, nome, idade e cidade, senão é removido)`);
}
