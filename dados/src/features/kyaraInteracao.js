// 💬 KYARA INTERAÇÃO
// 1) Grupo parado: quando ninguém fala por um tempo, a Kyara manda um áudio
//    chamando todo mundo (no máximo 2 vezes por dia, frases alternando).
// 2) Bom dia diário em áudio marcando todos.
// 3) Vídeo engraçado (Shorts do YouTube) em visualização única, 2x por dia.
// 4) Resposta em áudio quando alguém xinga a própria Kyara.
// 5) Anti-link em enquetes (normais, invisíveis ou que não dá pra apagar):
//    apaga, remove quem mandou e manda o áudio de risada.
//
// Comando (admins): interacao on|off

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import cron from 'node-cron';
import { gerarAudioLer } from '../funcs/tts/ler.js';
import { detectarInsulto } from './kyaraGuardiao.js';
import { ensureBinaries } from '../utils/binarios.js';
import { baixarMidiaYouTube } from './kyaraPlayNovo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ESTADO_FILE = path.resolve(__dirname, '..', '..', 'database', 'interacao.json');
const CACHE_AUDIO_DIR = path.resolve(__dirname, '..', '..', 'midias', 'interacao');
const FUSO = 'America/Sao_Paulo';

export const FRASES_GRUPO_PARADO = [
  'Vamos conversar gente, que grupo parado, meu Deus!',
  'Bora bando de cornos, acordem, vamoooss!'
];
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

/* ──────────────────────────── Utilidades ──────────────────────────── */

export function diaBrasil(ts = Date.now()) {
  return new Date(ts).toLocaleDateString('en-CA', { timeZone: FUSO });
}
export function horaBrasil(ts = Date.now()) {
  return Number(new Date(ts).toLocaleString('en-US', { timeZone: FUSO, hour: 'numeric', hour12: false })) % 24;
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

// Voz de reserva (sem chave): usada quando a voz principal (Gradium) não está configurada ou falha.
export async function gerarVozReserva(texto) {
  const url = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=pt-BR&q=' +
    encodeURIComponent(String(texto).slice(0, 190));
  const resposta = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36' },
    signal: AbortSignal.timeout(15000)
  });
  if (!resposta.ok) throw new Error(`voz reserva: HTTP ${resposta.status}`);
  const mp3 = Buffer.from(await resposta.arrayBuffer());
  if (mp3.length < 1000) throw new Error('voz reserva: áudio vazio');
  const bins = await ensureBinaries();
  const base = path.join(os.tmpdir(), `kyara-voz-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  try {
    fs.writeFileSync(`${base}.mp3`, mp3);
    // Deixa a voz fina, no estilo anime, parecida com a dos áudios gravados.
    await rodar(bins?.ffmpeg || 'ffmpeg', ['-y', '-i', `${base}.mp3`,
      '-af', 'aresample=48000,asetrate=48000*1.32,aresample=48000,atempo=0.86', '-ac', '1', '-ar', '48000',
      '-c:a', 'libopus', '-b:a', '48k', '-application', 'voip', `${base}.ogg`], 60000);
    return fs.readFileSync(`${base}.ogg`);
  } finally {
    fs.rmSync(`${base}.mp3`, { force: true });
    fs.rmSync(`${base}.ogg`, { force: true });
  }
}

async function gerarVoz(texto) {
  try {
    return (await gerarAudioLer(texto)).buffer;
  } catch {
    return gerarVozReserva(texto);
  }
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
  const meta = await sock.groupMetadata(grupo);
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
  body, isCmd, pushname, botJids = []
}) {
  if (!isGroup || !info?.message) return false;
  global.kyaraInteracaoSock = sock;
  iniciarAgendador();
  if (info.key?.fromMe) return false;

  const g = grupoEstado(from);
  g.ultimaMsg = Date.now();
  salvarEstado();

  // Anti-link em enquetes / convites
  if (!isGroupAdmin && !isOwner && ehEnquete(info.message) && temLinkDeGrupo(info.message)) {
    try { await sock.sendMessage(from, { delete: info.key }); } catch {}
    if (isBotAdmin) {
      try { await sock.groupParticipantsUpdate(from, [sender], 'remove'); } catch {}
    }
    try {
      const audio = await audioTTS(FRASE_LINK_ENQUETE, 'link-enquete');
      await sock.sendMessage(from, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true });
    } catch (e) { console.error('[INTERAÇÃO] Áudio anti-link:', e?.message || e); }
    return true;
  }

  // Xingou a Kyara (marcou ou respondeu a bot)
  if (body && !isCmd && interacaoLigada(from)) {
    const ctx = Object.values(info.message).find((v) => v && typeof v === 'object' && v.contextInfo)?.contextInfo || {};
    const nums = botJids.map((j) => String(j).split('@')[0].split(':')[0]);
    const alvo = [ctx.participant, ...(ctx.mentionedJid || [])].filter(Boolean)
      .some((j) => nums.includes(String(j).split('@')[0].split(':')[0]));
    const citaNome = /\bkyara\b/i.test(body);
    if ((alvo || citaNome) && detectarInsulto(body, true)) {
      const ultimo = avisosDesrespeito.get(sender) || 0;
      if (Date.now() - ultimo > 30 * 1000) {
        avisosDesrespeito.set(sender, Date.now());
        try {
          const audio = await audioTTS(fraseDesrespeito(pushname), primeiroNome(pushname) ? undefined : 'desrespeito-usuario');
          await sock.sendMessage(from, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: info });
        } catch (e) { console.error('[INTERAÇÃO] Áudio desrespeito:', e?.message || e); }
      }
    }
  }
  return false;
}

/* ───────────────────────────── Agendador ───────────────────────────── */

let agendadorIniciado = false;
function gruposAtivos() {
  return Object.entries(lerEstado().grupos).filter(([, g]) => g.ativo !== false).map(([id]) => id);
}

async function verificarGruposParados() {
  const sock = global.kyaraInteracaoSock;
  if (!sock) return;
  for (const grupo of gruposAtivos()) {
    const g = grupoEstado(grupo);
    if (!deveChamarGrupo(g)) continue;
    const idx = (g.frase || 0) % FRASES_GRUPO_PARADO.length;
    try {
      await enviarAudioMarcandoTodos(sock, grupo, FRASES_GRUPO_PARADO[idx], `parado-${idx}`);
      g.frase = idx + 1;
      g.chamados = [...(g.chamados || []), Date.now()].slice(-10);
      salvarEstado();
    } catch (e) { console.error('[INTERAÇÃO] Grupo parado:', grupo, e?.message || e); }
  }
}

async function bomDia() {
  const sock = global.kyaraInteracaoSock;
  if (!sock) return;
  for (const grupo of gruposAtivos()) {
    try { await enviarAudioMarcandoTodos(sock, grupo, FRASE_BOM_DIA, 'bom-dia'); }
    catch (e) { console.error('[INTERAÇÃO] Bom dia:', grupo, e?.message || e); }
    await new Promise((r) => setTimeout(r, 3000));
  }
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

async function videoDoDia() {
  const sock = global.kyaraInteracaoSock;
  if (!sock) return;
  let video;
  try {
    video = await baixarVideoEngracado(); // um vídeo só, enviado a todos os grupos
  } catch (e) {
    console.error('[INTERAÇÃO] Vídeo do dia:', String(e?.message || e).slice(0, 200));
    return;
  }
  for (const grupo of gruposAtivos()) {
    try {
      await sock.sendMessage(grupo, { video, mimetype: 'video/mp4', viewOnce: true, caption: '😂 Vídeo da Kyara pra animar o grupo! Reajam aí, gente 👀' });
    } catch (e) { console.error('[INTERAÇÃO] Vídeo do dia:', grupo, e?.message || e); }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

export function iniciarAgendador() {
  if (agendadorIniciado) return;
  agendadorIniciado = true;
  setInterval(() => verificarGruposParados().catch(() => {}), 10 * 60 * 1000);
  cron.schedule('0 8 * * *', () => bomDia().catch(() => {}), { timezone: FUSO });
  for (const hora of HORARIOS_VIDEO) {
    cron.schedule(`0 ${hora} * * *`, () => videoDoDia().catch(() => {}), { timezone: FUSO });
  }
  console.log(`[INTERAÇÃO] Agendador da Kyara iniciado (grupo parado, bom dia 8h, vídeo ${HORARIOS_VIDEO.join('h e ')}h).`);
}

/* ───────────────────────────── Comando ───────────────────────────── */

export function ehComandoInteracao(command) {
  return String(command || '').toLowerCase() === 'interacao';
}
export async function handleComandoInteracao({ from, q, isGroup, isGroupAdmin, isOwner, reply }) {
  if (!isGroup) return reply('Esse comando é só para grupos.');
  if (!isGroupAdmin && !isOwner) return reply('Só admins podem usar esse comando.');
  const op = String(q || '').trim().toLowerCase();
  const g = grupoEstado(from);
  if (op === 'on' || op === 'off') {
    g.ativo = op === 'on';
    salvarEstado();
    return reply(`💬 Interação da Kyara ${g.ativo ? 'ligada' : 'desligada'} neste grupo.`);
  }
  return reply(`💬 Interação: ${g.ativo !== false ? 'ligada' : 'desligada'}\nUse: interacao on | interacao off\n(grupo parado, bom dia, vídeo do dia e resposta a xingamentos)`);
}
