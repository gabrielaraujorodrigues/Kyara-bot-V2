// 💬 KYARA INTERAÇÃO
// 1) Grupo parado: quando ninguém fala por um tempo, a Kyara manda um áudio
//    chamando todo mundo (no máximo 2 vezes por dia, frases alternando).
// 2) Bom dia diário em áudio marcando todos.
// 3) Vídeo engraçado (Shorts do YouTube) em visualização única, 1x por dia.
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

async function audioTTS(texto, chaveCache) {
  if (chaveCache) {
    const arq = path.join(CACHE_AUDIO_DIR, `${chaveCache}.ogg`);
    if (fs.existsSync(arq)) return fs.readFileSync(arq);
    const { buffer } = await gerarAudioLer(texto);
    try { fs.mkdirSync(CACHE_AUDIO_DIR, { recursive: true }); fs.writeFileSync(arq, buffer); } catch {}
    return buffer;
  }
  return (await gerarAudioLer(texto)).buffer;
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
          const audio = await audioTTS(fraseDesrespeito(pushname));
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

const BUSCAS_VIDEO = ['shorts engraçados brasil', 'memes engraçados shorts', 'videos engraçados curtos', 'pegadinhas engraçadas shorts', 'shorts humor brasileiro'];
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
async function baixarVideoEngracado() {
  await ensureBinaries();
  const busca = BUSCAS_VIDEO[Math.floor(Math.random() * BUSCAS_VIDEO.length)];
  const lista = await rodar('yt-dlp', ['--flat-playlist', '--print', 'id', '--match-filter', 'duration<=60', `ytsearch15:${busca}`]);
  const ids = lista.split('\n').map((s) => s.trim()).filter(Boolean);
  if (!ids.length) throw new Error('nenhum vídeo encontrado');
  const id = ids[Math.floor(Math.random() * ids.length)];
  const arq = path.join(os.tmpdir(), `kyara-reel-${Date.now()}.mp4`);
  await rodar('yt-dlp', ['-f', 'mp4[height<=720]/best[ext=mp4]/best', '--max-filesize', '15M', '--merge-output-format', 'mp4', '-o', arq, `https://www.youtube.com/shorts/${id}`], 180000);
  const buffer = fs.readFileSync(arq);
  fs.rmSync(arq, { force: true });
  return buffer;
}

async function videoDoDia() {
  const sock = global.kyaraInteracaoSock;
  if (!sock) return;
  for (const grupo of gruposAtivos()) {
    try {
      const video = await baixarVideoEngracado();
      await sock.sendMessage(grupo, { video, mimetype: 'video/mp4', viewOnce: true, caption: '😂 Vídeo do dia da Kyara! Reajam aí, gente 👀' });
    } catch (e) { console.error('[INTERAÇÃO] Vídeo do dia:', grupo, e?.message || e); }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

export function iniciarAgendador() {
  if (agendadorIniciado) return;
  agendadorIniciado = true;
  setInterval(() => verificarGruposParados().catch(() => {}), 10 * 60 * 1000);
  cron.schedule('0 8 * * *', () => bomDia().catch(() => {}), { timezone: FUSO });
  cron.schedule('0 16 * * *', () => videoDoDia().catch(() => {}), { timezone: FUSO });
  console.log('[INTERAÇÃO] Agendador da Kyara iniciado (grupo parado, bom dia 8h, vídeo 16h).');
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
