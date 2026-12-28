// 💬 KYARA INTERAÇÃO
// 1) Grupo parado: quando ninguém fala por um tempo, a Kyara manda um áudio
//    chamando todo mundo (no máximo 2 vezes por dia, frases alternando).
// 2) Bom dia diário em áudio marcando todos.
// 3) Vídeo engraçado 2x por dia: primeiro do TikTok (perfis de humor em
//    dados/config/tiktok-perfis.json), depois Shorts do YouTube como reserva.
// 4) Resposta em áudio quando alguém xinga a própria Kyara.
// 5) Anti-spam automático: qualquer link (normal, invisível, em enquete,
//    convite) e anúncio de venda/golpe. Apaga, remove quem mandou e manda
//    o áudio de risada. Mesmo quando a mensagem não pode ser apagada, quem
//    mandou é removido.
// 6) Conversa por IA em áudio com quem puxa assunto com a Kyara. Ela lê as
//    últimas mensagens do grupo para entender o assunto e, de vez em quando,
//    entra na conversa sozinha.
// 6b) Moderação com IA (ver kyaraModeracaoIA.js): a Kyara julga, pelo
//    contexto, quem chama membro no privado, divulga grupo, manda link
//    suspeito ou puxa conversa maliciosa. Brincadeira e administrador não
//    são punidos; infração real leva aviso ou remoção.
// 7) Sexta-feira: áudio "Sextou" no lugar do bom dia.
// 8) Desafio mortal do dia (ver kyaraDesafioMortal.js).
//
// Comandos (admins): interacao on|off • antispam on|off • conversa on|off • moderacao on|off|aviso|remover

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { gerarVozKyara, gerarVozReserva, dividirParaVoz, TOM_DA_VOZ, RITMO_DA_VOZ } from '../funcs/tts/voz-kyara.js';
import { detectarInsulto } from './kyaraGuardiao.js';
import { ensureBinaries } from '../utils/binarios.js';
import { baixarMidiaYouTube } from './kyaraPlayNovo.js';
import { motivoDeSpam, textoDaMensagemInteira, linksDaMensagem } from './kyaraAntiSpam.js';
import { suspeitasDaMensagem, moderarComIA, avisosValidos, marcarRemocao } from './kyaraModeracaoIA.js';
import { deveConversar, conversar, ultimaRespostaPara, chamouKyara, lembrarMensagem, movimentoDoGrupo, gerarFalaLivre, escolherFormato, formatosRecentes, registrarFormato } from './kyaraConversa.js';
import { lancarDesafioDoGrupo, desafioLigado, jogoEmAndamento } from './kyaraDesafioMortal.js';
import ytSearch from 'yt-search';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ESTADO_FILE = path.resolve(__dirname, '..', '..', 'database', 'interacao.json');
const CACHE_AUDIO_DIR = path.resolve(__dirname, '..', '..', 'midias', 'interacao');
const TIKTOK_PERFIS_FILE = path.resolve(__dirname, '..', '..', 'config', 'tiktok-perfis.json');
const CONFIG_BOT_FILE = path.resolve(__dirname, '..', 'config.json');
const FUSO = 'America/Sao_Paulo';

// As duas primeiras já vêm gravadas; as outras são faladas na hora.
export const FRASES_GRUPO_PARADO = [
  'Vamos conversar gente, que grupo parado, meu Deus!',
  'Bora bando de cornos, acordem, vamoooss!',
  'Gente, cadê vocês? Me contem uma fofoca, tô entediada aqui!',
  'Alô, alô! Tem alguém vivo nesse grupo? Apareçam aí!',
  'Tá todo mundo trabalhando ou vocês me abandonaram? Falem comigo!',
  'Ei, pergunta do dia: o que vocês vão comer hoje? Quero saber de tudo!',
  'Esse silêncio tá me matando. Quem vai ser o primeiro a puxar assunto?',
  'Bora movimentar isso aqui! Qual foi a melhor coisa que aconteceu com vocês hoje?',
  'Gente, eu tô sozinha aqui falando com as paredes. Voltem, por favor!',
  'Que grupo quieto! Mandem um meme, uma música, qualquer coisa!'
];
export const FRASE_SEXTOU =
  'Sextou, membros! Vamos tomar uma hoje? Fiquem bem, tenham um bom dia, gente!';

/** Escolhe a próxima frase de grupo parado, sem repetir as últimas usadas. */
export function proximaFraseParado(usadas = [], total = FRASES_GRUPO_PARADO.length, sorteio = Math.random) {
  const recentes = (usadas || []).slice(-Math.min(total - 1, 5));
  const livres = [...Array(total).keys()].filter((i) => !recentes.includes(i));
  return livres[Math.floor(sorteio() * livres.length)];
}
export const FRASE_BOM_DIA =
  'Booommm diaaa queridos membros! Dormiram bem? Espero que sim. Que vocês tenham um ótimo dia. Obrigado!';
export const FRASE_LINK_ENQUETE =
  'Hahahahaha! Achou mesmo, burrinho, que iria sujar o grupo com suas migalhas? Achou errado, bebê! Muahahahahaha!';

export const REGRAS_PARADO = {
  inatividadeMs: 2 * 60 * 60 * 1000, // 2h sem mensagens
  intervaloMinimoMs: 4 * 60 * 60 * 1000, // 4h entre um chamado e outro
  maxPorDia: 2,
  horaInicio: 9,
  horaFim: 22
};

/* ───────────────────────────── Estado ───────────────────────────── */

let estado = null;
function lerEstado() {
  if (estado) return estado;
  try { estado = JSON.parse(fs.readFileSync(ESTADO_FILE, 'utf8')); } catch { estado = {}; }
  if (!estado.grupos || typeof estado.grupos !== 'object') estado.grupos = {};
  return estado;
}
let salvarTimer = null;
function salvarEstado() {
  clearTimeout(salvarTimer);
  salvarTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(ESTADO_FILE), { recursive: true });
      fs.writeFileSync(ESTADO_FILE, JSON.stringify(estado, null, 2));
    } catch (e) { console.error('[INTERAÇÃO] Erro ao salvar:', e?.message || e); }
  }, 2000);
}
function grupoEstado(grupo) {
  const st = lerEstado();
  st.grupos[grupo] = st.grupos[grupo] || { ativo: true, ultimaMsg: Date.now(), chamados: [], frase: 0 };
  return st.grupos[grupo];
}
export function interacaoLigada(grupo) { return grupoEstado(grupo).ativo !== false; }
export function antispamLigado(grupo) { return grupoEstado(grupo).antispam !== false; }
export function conversaLigada(grupo) { return grupoEstado(grupo).conversa !== false; }
export function moderacaoLigada(grupo) { return grupoEstado(grupo).moderacao !== false; }
/** No modo "só aviso" a moderação com IA nunca remove ninguém. */
export function moderacaoSoAvisa(grupo) { return grupoEstado(grupo).moderacaoSoAviso === true; }

/* ──────────────────────────── Utilidades ──────────────────────────── */

export function diaBrasil(ts = Date.now()) {
  return new Date(ts).toLocaleDateString('en-CA', { timeZone: FUSO });
}
export function horaBrasil(ts = Date.now()) {
  return Number(new Date(ts).toLocaleString('en-US', { timeZone: FUSO, hour: 'numeric', hour12: false })) % 24;
}

/** Dia da semana em Brasília: 0 = domingo ... 5 = sexta. */
export function diaDaSemanaBrasil(ts = Date.now()) {
  const nome = new Date(ts).toLocaleDateString('en-US', { timeZone: FUSO, weekday: 'short' });
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(nome);
}

// Decide se o grupo deve ser chamado agora (regra pura, testável).
export function deveChamarGrupo(g, agora = Date.now(), regras = REGRAS_PARADO) {
  if (!g || g.ativo === false) return false;
  const hora = horaBrasil(agora);
  if (hora < regras.horaInicio || hora >= regras.horaFim) return false;
  if (agora - (g.ultimaMsg || agora) < regras.inatividadeMs) return false;
  const hoje = diaBrasil(agora);
  const chamadosHoje = (g.chamados || []).filter((t) => diaBrasil(t) === hoje);
  if (chamadosHoje.length >= regras.maxPorDia) return false;
  const ultimo = Math.max(0, ...(g.chamados || []));
  if (agora - ultimo < regras.intervaloMinimoMs) return false;
  // Não chamar de novo se ninguém falou desde o último chamado.
  if (ultimo && (g.ultimaMsg || 0) < ultimo) return false;
  return true;
}

// Procura link de grupo em qualquer parte da mensagem (enquetes normais,
// invisíveis, V2/V3/V5, convites, mensagens embrulhadas etc.).
const REGEX_LINK = /chat\s*\.?\s*whatsapp\s*\.?\s*com\s*\/\s*(?:invite\/)?[a-z0-9]{10,}/i;
export function temLinkDeGrupo(message) {
  if (!message) return false;
  if (message.groupInviteMessage) return true;
  let texto;
  try { texto = JSON.stringify(message); } catch { return false; }
  // Remove caracteres invisíveis usados pra esconder o link.
  texto = texto.replace(/[\u200B-\u200F\u2060-\u2064\uFEFF\u00AD]/g, '').replace(/\\n/g, ' ');
  return REGEX_LINK.test(texto);
}
export function ehEnquete(message) {
  if (!message) return false;
  const s = JSON.stringify(message);
  return /poll(Creation|Update)Message/i.test(s);
}

// Palpite de gênero pelo nome do perfil (o WhatsApp não informa o gênero).
const NOMES_MASC_EM_A = new Set(['luca', 'joshua', 'jonatha', 'nikita', 'elias', 'matias', 'tomas', 'lucas', 'jonas', 'andreia']);
const NOMES_FEM = new Set(['raquel', 'isabel', 'beatriz', 'ester', 'ruth', 'ingrid', 'carmen', 'miriam', 'rachel', 'lais', 'thais', 'luiz']);
export function primeiroNome(nome) {
  const limpo = String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z\s]/g, ' ').trim().split(/\s+/)[0] || '';
  return limpo.length >= 2 ? limpo.charAt(0).toUpperCase() + limpo.slice(1).toLowerCase() : '';
}
export function pareceFeminino(nome) {
  const n = primeiroNome(nome).toLowerCase();
  if (!n) return false;
  if (n === 'luiz') return false;
  if (NOMES_FEM.has(n)) return true;
  if (NOMES_MASC_EM_A.has(n)) return false;
  return n.endsWith('a') || n.endsWith('ane') || n.endsWith('ele') || n.endsWith('ny') || n.endsWith('elly');
}
export function fraseDesrespeito(nomePerfil) {
  const nome = primeiroNome(nomePerfil);
  if (!nome) return 'Usuário, você não tem direitos! Está me desrespeitando, seu lixo. Calado!';
  return pareceFeminino(nomePerfil)
    ? `${nome}, você não tem direitos! Está me desrespeitando, sua lixo. Calada!`
    : `${nome}, você não tem direitos! Está me desrespeitando, seu lixo. Calado!`;
}

// Voz: todas as falas em áudio saem de funcs/tts/voz-kyara.js, que filtra o
// texto (risadas, emojis, símbolos), gera a voz e afina no tom do áudio do menu.
export { dividirParaVoz, gerarVozReserva, TOM_DA_VOZ, RITMO_DA_VOZ };

export async function gerarVoz(texto) {
  return gerarVozKyara(texto);
}

// Os áudios fixos (parado-0, parado-1, bom-dia, desrespeito-usuario) já vêm gravados em dados/midias/interacao.
async function audioTTS(texto, chaveCache) {
  if (chaveCache) {
    const arq = path.join(CACHE_AUDIO_DIR, `${chaveCache}.ogg`);
    if (fs.existsSync(arq)) return fs.readFileSync(arq);
    const buffer = await gerarVoz(texto);
    try { fs.mkdirSync(CACHE_AUDIO_DIR, { recursive: true }); fs.writeFileSync(arq, buffer); } catch {}
    return buffer;
  }
  return gerarVoz(texto);
}

async function membros(sock, grupo) {
  // Se a lista de membros falhar, o áudio vai mesmo assim (sem marcar).
  const meta = await sock.groupMetadata(grupo).catch(() => null);
  return (meta?.participants || []).map((p) => p.id || p.jid || p.lid).filter(Boolean);
}

async function enviarAudioMarcandoTodos(sock, grupo, texto, chave) {
  const mentions = await membros(sock, grupo);
  const audio = await audioTTS(texto, chave);
  await sock.sendMessage(grupo, {
    audio, mimetype: 'audio/ogg; codecs=opus', ptt: true, mentions,
    contextInfo: { mentionedJid: mentions }
  });
}

/* ────────────────────── Hook de cada mensagem ────────────────────── */

const avisosDesrespeito = new Map();

export async function handleKyaraInteracao({
  sock, info, from, sender, isGroup, isGroupAdmin, isBotAdmin, isOwner,
  body, isCmd, pushname, botJids = [], nomeDono = '', nomeBot = ''
}) {
  if (!isGroup || !info?.message) return false;
  global.kyaraInteracaoSock = sock;
  iniciarAgendador();
  if (info.key?.fromMe) return false;

  const g = grupoEstado(from);
  g.ultimaMsg = Date.now();
  salvarEstado();

  // Anti-spam automático: link (até escondido ou em enquete) e venda/golpe
  // Administrador e dono nunca passam pela moderação.
  if (!isGroupAdmin && !isOwner) {
    const motivo = antispamLigado(from) ? motivoDeSpam(info.message, { ehComando: !!isCmd }) : null;
    if (moderacaoLigada(from)) {
      // Moderação com IA: antes de punir, a IA confere o contexto (brincadeira não é punida).
      const suspeitas = isCmd && !motivo ? [] : suspeitasDaMensagem(textoDaMensagemInteira(info.message), {
        temLink: linksDaMensagem(info.message).length > 0
      });
      if (suspeitas.length || motivo) {
        // Não trava as outras mensagens do grupo enquanto a IA pensa.
        moderarMensagem({ sock, info, from, sender, isBotAdmin, motivo, suspeitas, nome: primeiroNome(pushname), nomeBot: primeiroNome(nomeBot) || 'Kyara' })
          .catch((e) => console.error('[MODERAÇÃO IA]', e?.message || e));
        if (motivo) return true;
      }
    } else if (motivo) {
      await punirSpam({ sock, info, from, sender, isBotAdmin, motivo });
      return true;
    }
  }

  if (!body || isCmd || !interacaoLigada(from)) return false;
  lembrarMensagem(from, primeiroNome(pushname) || 'Alguém', body);

  const ctx = Object.values(info.message).find((v) => v && typeof v === 'object' && v.contextInfo)?.contextInfo || {};
  const nums = botJids.map((j) => String(j).split('@')[0].split(':')[0]);
  const citados = [ctx.participant, ...(ctx.mentionedJid || [])].filter(Boolean);
  const alvo = citados.some((j) => nums.includes(String(j).split('@')[0].split(':')[0]));
  // Respondendo ou marcando outra pessoa: a conversa não é com a Kyara.
  const falouComOutro = citados.length > 0 && !alvo;

  // Xingou a Kyara (marcou, respondeu ou escreveu "kyara"/"bot")
  const citaNome = /\b(kyara|bot)\b/i.test(body);
  if ((alvo || citaNome) && detectarInsulto(body, true)) {
    const ultimo = avisosDesrespeito.get(sender) || 0;
    if (Date.now() - ultimo > 30 * 1000) {
      avisosDesrespeito.set(sender, Date.now());
      try {
        const audio = await audioTTS(fraseDesrespeito(pushname), primeiroNome(pushname) ? undefined : 'desrespeito-usuario');
        await sock.sendMessage(from, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: info });
      } catch (e) { console.error('[INTERAÇÃO] Áudio desrespeito:', e?.message || e); }
    }
    return false;
  }

  // Conversa por IA, respondida por texto ou áudio, o que for mais natural (não trava as outras mensagens do grupo)
  if (conversaLigada(from) && !jogoEmAndamento(from)) {
    if (deveConversar({ texto: body, falouComBot: alvo, falouComOutro, ultimaResposta: ultimaRespostaPara(from, sender) })) {
      conversar({
        sock, info, grupo: from, pessoa: sender, texto: body, nome: primeiroNome(pushname),
        ehDono: !!isOwner, nomeDono: primeiroNome(nomeDono), nomeBot: primeiroNome(nomeBot) || 'Kyara', gerarVoz,
        chamouDireto: alvo || chamouKyara(body)
      }).catch((e) => console.error('[CONVERSA]', e?.message || e));
    } else if (deveEntrarNaConversa({ movimento: movimentoDoGrupo(from), ultimaEntrada: g.ultimaEntrada || 0 })) {
      g.ultimaEntrada = Date.now();
      salvarEstado();
      entrarNaConversa(sock, from, info, primeiroNome(nomeBot) || 'Kyara').catch((e) => console.error('[CONVERSA]', e?.message || e));
    }
  }
  return false;
}

/* A Kyara entra sozinha na conversa quando o grupo está animado: no máximo
 * uma vez a cada 40 minutos, e só de vez em quando (regra pura, testável). */
export const REGRAS_ENTRADA = { movimentoMinimo: 6, intervaloMs: 40 * 60 * 1000, chance: 0.12 };
export function deveEntrarNaConversa({ movimento = 0, ultimaEntrada = 0, agora = Date.now(), sorteio = Math.random() }, regras = REGRAS_ENTRADA) {
  if (movimento < regras.movimentoMinimo) return false;
  if (agora - ultimaEntrada < regras.intervaloMs) return false;
  return sorteio < regras.chance;
}

async function entrarNaConversa(sock, grupo, info, nomeBot) {
  const fala = await gerarFalaLivre({
    grupo, nomeBot,
    instrucao: 'Entre nessa conversa do grupo como mais uma amiga: comente o assunto que estão falando com uma opinião, uma zoeira leve ou uma pergunta. Uma ou duas frases curtas.'
  });
  if (!fala) return; // sem IA disponível, a Kyara fica quieta
  lembrarMensagem(grupo, nomeBot, fala);
  let formato = escolherFormato({ resposta: fala, ultimosFormatos: formatosRecentes(grupo) });
  if (formato === 'audio') {
    try {
      const audio = await gerarVoz(fala);
      await sock.sendMessage(grupo, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: info });
    } catch (e) {
      console.error('[CONVERSA] Voz:', String(e?.message || e).slice(0, 160));
      formato = 'texto';
    }
  }
  if (formato === 'texto') await sock.sendMessage(grupo, { text: fala }, { quoted: info });
  registrarFormato(grupo, formato);
}

// Julga a mensagem com IA e guarda os avisos. Se nenhuma IA responder e a
// mensagem bater na regra fixa do anti-spam (link/venda), vale a regra fixa.
async function moderarMensagem({ sock, info, from, sender, isBotAdmin, motivo, suspeitas, nome, nomeBot }) {
  const g = grupoEstado(from);
  const numero = String(sender).split('@')[0].split(':')[0];
  const validos = () => avisosValidos(g.avisosIA?.[numero]);
  // Grava o aviso assim que a decisão sai, antes dos envios.
  const anotar = (acao) => {
    if (acao === 'avisar') {
      g.avisosIA = g.avisosIA || {};
      g.avisosIA[numero] = [...validos(), Date.now()].slice(-5);
      salvarEstado();
    } else if (acao === 'remover' && g.avisosIA?.[numero]) {
      delete g.avisosIA[numero];
      salvarEstado();
    }
  };
  const resultado = await moderarComIA({
    sock, info, grupo: from, pessoa: sender, nome, suspeitas, botEhAdmin: !!isBotAdmin,
    soAviso: moderacaoSoAvisa(from), avisosAnteriores: validos, aoDecidir: anotar, nomeBot,
    forcar: !!motivo || suspeitas.includes('link')
  });
  if (resultado === null && motivo) await punirSpam({ sock, info, from, sender, isBotAdmin, motivo });
}

async function punirSpam({ sock, info, from, sender, isBotAdmin, motivo }) {
  try { await sock.sendMessage(from, { delete: info.key }); } catch {}
  // Mesmo que a mensagem não possa ser apagada, quem mandou é removido.
  if (isBotAdmin) {
    marcarRemocao(from, sender);
    try { await sock.groupParticipantsUpdate(from, [sender], 'remove'); } catch {}
  }
  const numero = String(sender).split('@')[0].split(':')[0];
  try {
    await sock.sendMessage(from, {
      text: motivo === 'venda'
        ? `🚫 @${numero} ${isBotAdmin ? 'foi removido(a)' : 'mandou mensagem proibida'}: venda e divulgação não são permitidas aqui.`
        : `🚫 @${numero} ${isBotAdmin ? 'foi removido(a)' : 'mandou mensagem proibida'}: link não é permitido aqui.` +
          (isBotAdmin ? '' : '\nPreciso ser administradora para remover.'),
      mentions: [sender]
    });
  } catch {}
  try {
    const audio = await audioTTS(FRASE_LINK_ENQUETE, 'link-enquete');
    await sock.sendMessage(from, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true });
  } catch (e) { console.error('[INTERAÇÃO] Áudio anti-spam:', e?.message || e); }
  console.log(`[INTERAÇÃO] Anti-spam (${motivo}) em ${from}: ${numero}`);
}

/* ───────────────────────────── Agendador ───────────────────────────── */

let agendadorIniciado = false;

// Grupos que já conversaram com o bot (usado pelo aviso de grupo parado).
function gruposAtivos() {
  return Object.entries(lerEstado().grupos).filter(([, g]) => g.ativo !== false).map(([id]) => id);
}

// Todos os grupos em que o bot está (bom dia e vídeo), mesmo os que ainda
// não mandaram mensagem desde que o bot ligou. Pula os desligados com
// /interacao off e os grupos fechados onde o bot não pode escrever.
async function gruposParaEnviar(sock) {
  const desligado = (id) => lerEstado().grupos[id]?.ativo === false;
  try {
    const todos = await sock.groupFetchAllParticipating();
    const bot = [sock?.user?.id, sock?.user?.lid].map((j) => String(j || '').split('@')[0].split(':')[0]).filter(Boolean);
    const ids = Object.values(todos || {}).filter((meta) => {
      if (!meta?.id || desligado(meta.id) || meta.isCommunity) return false;
      if (!meta.announce) return true;
      return (meta.participants || []).some((m) => m.admin &&
        [m.id, m.jid, m.lid, m.phoneNumber].some((j) => bot.includes(String(j || '').split('@')[0].split(':')[0])));
    }).map((meta) => meta.id);
    if (ids.length) return ids;
  } catch (e) {
    console.warn('[INTERAÇÃO] Lista de grupos:', String(e?.message || e).slice(0, 120));
  }
  return gruposAtivos();
}

/* Agenda diária (horário de Brasília). Se o bot estiver desligado na hora
 * certa, ele ainda envia ao voltar, enquanto estiver dentro da tolerância. */
export const HORA_BOM_DIA = 8;
export const TOLERANCIA_BOM_DIA_H = 3; // bom dia vale das 8h até antes das 11h
export const TOLERANCIA_VIDEO_H = 3;   // cada vídeo vale por até 3 horas depois do horário
export const HORA_DESAFIO = 20;        // desafio mortal do dia
export const TOLERANCIA_DESAFIO_H = 2; // vale das 20h até antes das 22h

/** Regra pura: o que já deveria ter sido enviado hoje e ainda não foi. */
export function tarefasPendentes(agenda, agora = Date.now(), horariosVideo = [12, 19]) {
  const hoje = diaBrasil(agora);
  const hora = horaBrasil(agora);
  const feitas = agenda?.dia === hoje ? (agenda.feitas || []) : [];
  const pendentes = [];
  // Na sexta-feira, o "Sextou" entra no lugar do bom dia.
  const saudacao = diaDaSemanaBrasil(agora) === 5 ? 'sextou' : 'bomDia';
  if (hora >= HORA_BOM_DIA && hora < HORA_BOM_DIA + TOLERANCIA_BOM_DIA_H && !feitas.includes(saudacao)) pendentes.push(saudacao);
  if (hora >= HORA_DESAFIO && hora < HORA_DESAFIO + TOLERANCIA_DESAFIO_H && !feitas.includes('desafio')) pendentes.push('desafio');
  for (const h of horariosVideo) {
    if (hora >= h && hora < h + TOLERANCIA_VIDEO_H && !feitas.includes(`video${h}`)) pendentes.push(`video${h}`);
  }
  return pendentes;
}

function marcarFeita(tarefa) {
  const st = lerEstado();
  const hoje = diaBrasil();
  if (st.agenda?.dia !== hoje) st.agenda = { dia: hoje, feitas: [] };
  if (!st.agenda.feitas.includes(tarefa)) st.agenda.feitas.push(tarefa);
  salvarEstado();
}

async function verificarGruposParados() {
  const sock = global.kyaraInteracaoSock;
  if (!sock) return;
  for (const grupo of gruposAtivos()) {
    const g = grupoEstado(grupo);
    if (!deveChamarGrupo(g)) continue;
    try {
      // Primeiro tenta uma frase nova criada pela IA; sem IA, usa a lista sem repetir as últimas.
      const nova = await gerarFalaLivre({
        nomeBot: 'Kyara', evitar: g.ultimaFalaParado || '',
        instrucao: 'O grupo está parado há horas. Chame todo mundo para conversar com uma frase criativa e engraçada, diferente a cada vez: pode ser uma pergunta curiosa, um assunto do momento ou uma zoeira leve com o silêncio. Uma ou duas frases curtas.'
      }).catch(() => null);
      if (nova) {
        await enviarAudioMarcandoTodos(sock, grupo, nova);
        g.ultimaFalaParado = nova;
      } else {
        const idx = proximaFraseParado(g.frasesUsadas);
        await enviarAudioMarcandoTodos(sock, grupo, FRASES_GRUPO_PARADO[idx], `parado-${idx}`);
        g.frasesUsadas = [...(g.frasesUsadas || []), idx].slice(-6);
      }
      g.chamados = [...(g.chamados || []), Date.now()].slice(-10);
      salvarEstado();
    } catch (e) { console.error('[INTERAÇÃO] Grupo parado:', grupo, e?.message || e); }
  }
}

// Bom dia (ou "Sextou", na sexta-feira). Devolve quantos grupos receberam.
async function saudacaoDoDia(frase, arquivo, nome) {
  const sock = global.kyaraInteracaoSock;
  if (!sock) return 0;
  let enviados = 0;
  for (const grupo of await gruposParaEnviar(sock)) {
    try { await enviarAudioMarcandoTodos(sock, grupo, frase, arquivo); enviados += 1; }
    catch (e) { console.error(`[INTERAÇÃO] ${nome}:`, grupo, e?.message || e); }
    await new Promise((r) => setTimeout(r, 3000));
  }
  console.log(`[INTERAÇÃO] ${nome} enviado para ${enviados} grupo(s).`);
  return enviados;
}
const bomDia = () => saudacaoDoDia(FRASE_BOM_DIA, 'bom-dia', 'Bom dia');
const sextou = () => saudacaoDoDia(FRASE_SEXTOU, 'sextou', 'Sextou');

function idsDoDono() {
  try {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_BOT_FILE, 'utf8'));
    return [cfg.numerodono, cfg.lidowner].map((j) => String(j || '').split('@')[0].split(':')[0]).filter(Boolean);
  } catch { return []; }
}

// Desafio mortal do dia. Devolve quantos grupos receberam.
async function desafioDoDia() {
  const sock = global.kyaraInteracaoSock;
  if (!sock) return 0;
  const grupos = (await gruposParaEnviar(sock)).filter(desafioLigado);
  if (!grupos.length) return 1; // nenhum grupo com o desafio ligado: nada a fazer hoje
  let lancados = 0;
  for (const grupo of grupos) {
    try { if (await lancarDesafioDoGrupo(sock, grupo, { idsDoDono: idsDoDono() })) lancados += 1; }
    catch (e) { console.error('[INTERAÇÃO] Desafio mortal:', grupo, e?.message || e); }
    await new Promise((r) => setTimeout(r, 3000));
  }
  console.log(`[INTERAÇÃO] Desafio mortal lançado em ${lancados} grupo(s).`);
  return lancados;
}

function rodar(cmd, args, timeout = 120000) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args);
    let out = '', err = '';
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('timeout')); }, timeout);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (c) => { clearTimeout(t); c === 0 ? resolve(out) : reject(new Error(err.slice(-300))); });
  });
}
const HASHTAGS_VIDEO = ['shortsengracados', 'humorbrasil', 'memesbr', 'videosengracados', 'tentenaorir', 'memesbrasileiros', 'comediabrasil', 'risadas', 'videosvirais', 'pegadinhas'];
export const HORARIOS_VIDEO = [12, 19]; // dois vídeos por dia (horário de Brasília)
const videosJaEnviados = [];

// Lista Shorts do YouTube (a listagem funciona mesmo quando o download direto está bloqueado).
async function listarShorts() {
  await ensureBinaries();
  const tags = [...HASHTAGS_VIDEO].sort(() => Math.random() - 0.5);
  for (const tag of tags.slice(0, 3)) {
    try {
      const lista = await rodar('yt-dlp', ['--flat-playlist', '--print', 'id', '--playlist-end', '25',
        `https://www.youtube.com/hashtag/${tag}/shorts`], 60000);
      const ids = lista.split('\n').map((x) => x.trim()).filter((x) => /^[\w-]{11}$/.test(x) && !videosJaEnviados.includes(x));
      if (ids.length) return ids.sort(() => Math.random() - 0.5);
    } catch {}
  }
  // Reserva: procura vídeos curtos pela busca comum do YouTube.
  for (const termo of ['shorts engraçados brasil', 'memes brasileiros shorts', 'tente não rir shorts']) {
    try {
      const achados = ((await ytSearch(termo))?.videos || [])
        .filter((v) => v.videoId && Number(v.seconds) >= 5 && Number(v.seconds) <= 90 && !videosJaEnviados.includes(v.videoId))
        .map((v) => v.videoId);
      if (achados.length) return achados.sort(() => Math.random() - 0.5);
    } catch {}
  }
  throw new Error('nenhum vídeo encontrado');
}

async function baixarDireto(id) {
  const arq = path.join(os.tmpdir(), `kyara-reel-${Date.now()}.mp4`);
  try {
    await rodar('yt-dlp', ['-f', 'mp4[height<=720]/best[ext=mp4]/best', '--max-filesize', '15M', '--merge-output-format', 'mp4', '-o', arq, `https://www.youtube.com/shorts/${id}`], 180000);
    return fs.readFileSync(arq);
  } finally {
    fs.rmSync(arq, { force: true });
  }
}

// Quando o YouTube bloqueia a hospedagem: baixa pelos mesmos caminhos alternativos do /video.
async function baixarPorCaminhoAlternativo(id) {
  let baixado = null;
  try {
    baixado = await baixarMidiaYouTube({ id, title: 'Vídeo do dia', author: 'YouTube', seconds: 0 }, 'video');
    return fs.readFileSync(baixado.file);
  } finally {
    if (baixado?.dir) fs.rmSync(baixado.dir, { recursive: true, force: true });
  }
}

/* ───────────────────────────── TikTok ───────────────────────────── */

// Perfis de humor de onde saem os vídeos. Para trocar, edite dados/config/tiktok-perfis.json.
export const PERFIS_TIKTOK_PADRAO = ['portadosfundos', 'whinderssonnunes', 'tirullipa', 'luvadepedreiro', 'raphaelghanem', 'gkay'];
export function perfisTikTok() {
  try {
    const lista = JSON.parse(fs.readFileSync(TIKTOK_PERFIS_FILE, 'utf8'));
    const perfis = (Array.isArray(lista) ? lista : lista?.perfis || [])
      .map((p) => String(p || '').trim().replace(/^@/, '')).filter((p) => /^[\w.]{2,30}$/.test(p));
    if (perfis.length) return perfis;
  } catch {}
  return PERFIS_TIKTOK_PADRAO;
}

/** Regra pura: escolhe, da lista de um perfil, os vídeos curtos ainda não enviados. */
export function escolherVideosTikTok(linhas, jaEnviados = []) {
  return String(linhas || '').split('\n').map((linha) => {
    const [id, duracao, views] = linha.trim().split('|');
    return { id, duracao: Number(duracao), views: Number(views) || 0 };
  }).filter((v) => /^\d{15,22}$/.test(v.id || '') && v.duracao >= 5 && v.duracao <= 90 && !jaEnviados.includes(v.id))
    .sort((a, b) => b.views - a.views);
}

function videosEnviados() {
  const st = lerEstado();
  if (!Array.isArray(st.videosEnviados)) st.videosEnviados = [...videosJaEnviados];
  return st.videosEnviados;
}
function anotarVideoEnviado(id) {
  const lista = videosEnviados();
  lista.push(id);
  if (lista.length > 200) lista.splice(0, lista.length - 200);
  salvarEstado();
}

// O TikTok entrega vídeo em um formato que alguns celulares não tocam no WhatsApp: converte para o formato comum.
async function converterParaWhatsApp(entrada) {
  const bins = await ensureBinaries();
  const saida = `${entrada}.wa.mp4`;
  try {
    await rodar(bins?.ffmpeg || 'ffmpeg', ['-y', '-i', entrada, '-t', '95',
      '-vf', "scale='min(720,iw)':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', saida], 180000);
    return fs.readFileSync(saida);
  } finally {
    fs.rmSync(saida, { force: true });
  }
}

async function baixarDoTikTok() {
  await ensureBinaries();
  let ultimoErro = new Error('nenhum vídeo do TikTok encontrado');
  for (const perfil of [...perfisTikTok()].sort(() => Math.random() - 0.5).slice(0, 3)) {
    try {
      const lista = await rodar('yt-dlp', ['--flat-playlist', '--no-warnings', '--print', '%(id)s|%(duration)s|%(view_count)s',
        '--playlist-end', '20', `https://www.tiktok.com/@${perfil}`], 60000);
      // Entre os mais vistos do perfil, sorteia um (para não mandar sempre o mesmo estilo).
      const candidatos = escolherVideosTikTok(lista, videosEnviados()).slice(0, 8).sort(() => Math.random() - 0.5);
      for (const video of candidatos.slice(0, 2)) {
        const arq = path.join(os.tmpdir(), `kyara-tiktok-${Date.now()}.mp4`);
        try {
          await rodar('yt-dlp', ['--no-warnings', '--no-playlist', '--max-filesize', '40M', '-o', arq,
            `https://www.tiktok.com/@${perfil}/video/${video.id}`], 120000);
          const buffer = await converterParaWhatsApp(arq);
          if (buffer.length < 20 * 1024) throw new Error('vídeo vazio');
          if (buffer.length > 40 * 1024 * 1024) throw new Error('vídeo grande demais');
          anotarVideoEnviado(video.id);
          return { buffer, origem: `TikTok @${perfil}` };
        } catch (e) {
          ultimoErro = e;
        } finally {
          fs.rmSync(arq, { force: true });
        }
      }
    } catch (e) {
      ultimoErro = e;
    }
  }
  throw ultimoErro;
}

/** Vídeo do dia: tenta o TikTok e, se não der, os Shorts do YouTube. Devolve { buffer, origem }. */
export async function baixarVideoDoDia() {
  try {
    return await baixarDoTikTok();
  } catch (e) {
    console.warn('[INTERAÇÃO] TikTok indisponível, usando YouTube:', String(e?.message || e).slice(0, 160));
    return { buffer: await baixarVideoEngracado(), origem: 'YouTube' };
  }
}

export async function baixarVideoEngracado() {
  const ids = await listarShorts();
  let ultimoErro = null;
  for (const id of ids.slice(0, 3)) {
    for (const baixar of [baixarDireto, baixarPorCaminhoAlternativo]) {
      try {
        const buffer = await baixar(id);
        if (buffer.length < 20 * 1024) throw new Error('vídeo vazio');
        if (buffer.length > 40 * 1024 * 1024) throw new Error('vídeo grande demais');
        videosJaEnviados.push(id);
        if (videosJaEnviados.length > 60) videosJaEnviados.shift();
        return buffer;
      } catch (e) {
        ultimoErro = e;
      }
    }
  }
  throw ultimoErro || new Error('não consegui baixar');
}

// Devolve quantos grupos receberam.
async function videoDoDia() {
  const sock = global.kyaraInteracaoSock;
  if (!sock) return 0;
  const { buffer: video, origem } = await baixarVideoDoDia(); // um vídeo só, enviado a todos os grupos
  console.log(`[INTERAÇÃO] Vídeo do dia veio de: ${origem}.`);
  let enviados = 0;
  for (const grupo of await gruposParaEnviar(sock)) {
    try {
      await sock.sendMessage(grupo, { video, mimetype: 'video/mp4', caption: '😂 Vídeo da Kyara pra animar o grupo! Reajam aí, gente 👀' });
      enviados += 1;
    } catch (e) { console.error('[INTERAÇÃO] Vídeo do dia:', grupo, e?.message || e); }
    await new Promise((r) => setTimeout(r, 5000));
  }
  console.log(`[INTERAÇÃO] Vídeo do dia enviado para ${enviados} grupo(s).`);
  return enviados;
}

const TAREFAS = { bomDia, sextou, desafio: desafioDoDia };

let agendaOcupada = false;
const tentativas = new Map(); // tarefa → { vezes, proxima }

// Confere a agenda a cada minuto. Uma tarefa que falha é tentada de novo
// depois de 10 minutos (até 4 vezes), em vez de ser perdida.
export async function conferirAgenda() {
  const sock = global.kyaraInteracaoSock;
  if (agendaOcupada || !sock?.user) return;
  agendaOcupada = true;
  try {
    for (const tarefa of tarefasPendentes(lerEstado().agenda, Date.now(), HORARIOS_VIDEO)) {
      const chave = `${diaBrasil()}:${tarefa}`;
      const t = tentativas.get(chave) || { vezes: 0, proxima: 0 };
      if (t.vezes >= 4) { marcarFeita(tarefa); continue; }
      if (Date.now() < t.proxima) continue;
      tentativas.set(chave, { vezes: t.vezes + 1, proxima: Date.now() + 10 * 60 * 1000 });
      try {
        const enviados = await (TAREFAS[tarefa] || videoDoDia)();
        if (enviados > 0) marcarFeita(tarefa);
      } catch (e) {
        console.error(`[INTERAÇÃO] ${tarefa} (tentativa ${t.vezes + 1}):`, String(e?.message || e).slice(0, 200));
      }
    }
  } finally {
    agendaOcupada = false;
  }
}

export function iniciarAgendador() {
  if (agendadorIniciado) return;
  agendadorIniciado = true;
  setInterval(() => verificarGruposParados().catch(() => {}), 10 * 60 * 1000).unref?.();
  setInterval(() => conferirAgenda().catch(() => {}), 60 * 1000).unref?.();
  setTimeout(() => conferirAgenda().catch(() => {}), 20 * 1000).unref?.();
  console.log(`[INTERAÇÃO] Agendador da Kyara iniciado (grupo parado, bom dia ${HORA_BOM_DIA}h, vídeo ${HORARIOS_VIDEO.join('h e ')}h, desafio mortal ${HORA_DESAFIO}h).`);
}

/** Chamado assim que o WhatsApp conecta: a agenda não depende mais de alguém mandar mensagem. */
export function iniciarInteracao(sock) {
  if (!sock) return;
  global.kyaraInteracaoSock = sock;
  iniciarAgendador();
}

/* ───────────────────────────── Comando ───────────────────────────── */

const COMANDOS = {
  interacao: ['ativo', '💬 Interação da Kyara', '(grupo parado, bom dia, vídeo do dia e resposta a xingamentos)'],
  antispam: ['antispam', '🚫 Anti-spam', '(remove quem manda link, link escondido, link em enquete ou anúncio de venda)'],
  conversa: ['conversa', '🗣️ Conversa por IA', '(a Kyara responde, por texto ou áudio, quem puxa assunto com ela)'],
  moderacao: ['moderacao', '🛡️ Moderação com IA', '(a Kyara analisa o contexto e avisa ou remove quem chama no privado, divulga grupo, manda link suspeito ou puxa conversa maliciosa; brincadeira e administrador não são punidos)']
};
export function ehComandoInteracao(command) {
  return Object.hasOwn(COMANDOS, String(command || '').toLowerCase());
}
export async function handleComandoInteracao({ command = 'interacao', from, q, isGroup, isGroupAdmin, isOwner, reply }) {
  if (!isGroup) return reply('Esse comando é só para grupos.');
  if (!isGroupAdmin && !isOwner) return reply('Só admins podem usar esse comando.');
  const nome = Object.hasOwn(COMANDOS, String(command).toLowerCase()) ? String(command).toLowerCase() : 'interacao';
  const [campo, titulo, detalhe] = COMANDOS[nome];
  const op = String(q || '').trim().toLowerCase();
  const g = grupoEstado(from);
  if (nome === 'moderacao') {
    if (op === 'aviso' || op === 'remover') {
      g.moderacao = true;
      g.moderacaoSoAviso = op === 'aviso';
      salvarEstado();
      return reply(`${titulo}: ligada, ${op === 'aviso' ? 'só avisa (não remove ninguém)' : 'avisa e remove'} neste grupo.`);
    }
    if (op !== 'on' && op !== 'off') {
      const modo = g.moderacaoSoAviso === true ? 'só avisa' : 'avisa e remove';
      return reply(`${titulo}: ${g.moderacao !== false ? `ligada (${modo})` : 'desligada'}\nUse: moderacao on | moderacao off | moderacao aviso | moderacao remover\n${detalhe}`);
    }
  }
  if (op === 'on' || op === 'off') {
    g[campo] = op === 'on';
    salvarEstado();
    return reply(`${titulo}: ${g[campo] ? 'ligado' : 'desligado'} neste grupo.`);
  }
  return reply(`${titulo}: ${g[campo] !== false ? 'ligado' : 'desligado'}\nUse: ${nome} on | ${nome} off\n${detalhe}`);
}
