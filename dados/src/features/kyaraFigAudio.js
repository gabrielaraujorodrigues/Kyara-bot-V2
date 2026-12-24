// 🔊 KYARA FIGURINHA COM ÁUDIO
// Cria a figurinha com som que chegou no WhatsApp em novembro de 2026.
//
// Como usar (comando: figaudio, também figsom, ssom, saudio, stickeraudio):
//  1. Responda a um VÍDEO com o comando → figurinha animada com o som do vídeo.
//  2. Responda a um ÁUDIO com o comando, mandando junto uma foto ou vídeo
//     (o comando vai na legenda) → figurinha com aquele áudio.
//  3. Mande ou responda a uma FOTO ou FIGURINHA com o comando → a Kyara pede
//     o áudio; mande um áudio (ou grave) em até 2 minutos.
//
// Limites do WhatsApp: até 10 segundos de som em figurinha parada e até 5
// segundos em figurinha animada.
//
// Precisa da biblioteca "baileys" na versão 7.3.0 ou mais nova (já está no
// package.json). Em versão mais antiga, o comando avisa e não envia nada.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { criarFigurinha } from '../funcs/utils/sticker.js';
import { ensureBinaries } from '../utils/binarios.js';

export const LIMITES_FIG_AUDIO = { paradaSeg: 10, animadaSeg: 5, esperaAudioMs: 2 * 60 * 1000, maxMidiaBytes: 30 * 1024 * 1024 };
const COMANDOS = ['figaudio', 'figuaudio', 'figsom', 'ssom', 'saudio', 'stickeraudio', 'figurinhaaudio', 'figurinhasom'];

const numeroDe = (jid) => String(jid || '').split('@')[0].split(':')[0];

/* ───────────────────────────── Regras puras ───────────────────────────── */

export function ehComandoFigAudio(command) {
  return COMANDOS.includes(String(command || '').toLowerCase());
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

/**
 * Acha, na mensagem e na mensagem respondida, o que vira figurinha e o que vira som.
 * Devolve { visual: { tipo, midia } | null, audio: { tipo, midia } | null }.
 */
export function escolherMidias(message) {
  const propria = desembrulhar(message);
  const ctx = Object.values(propria).find((v) => v && typeof v === 'object' && v.contextInfo)?.contextInfo;
  const citada = desembrulhar(ctx?.quotedMessage);
  const visualDe = (m) => (m.videoMessage ? { tipo: 'video', midia: m.videoMessage }
    : m.imageMessage ? { tipo: 'image', midia: m.imageMessage }
      : m.stickerMessage ? { tipo: 'sticker', midia: m.stickerMessage } : null);
  const visual = visualDe(propria) || visualDe(citada);
  let audio = citada.audioMessage ? { tipo: 'audio', midia: citada.audioMessage }
    : propria.audioMessage ? { tipo: 'audio', midia: propria.audioMessage } : null;
  // Sem áudio separado, o som vem do próprio vídeo.
  if (!audio && visual?.tipo === 'video') audio = { tipo: 'video', midia: visual.midia };
  return { visual, audio };
}

/** Quantos segundos de som cabem na figurinha. */
export function limiteDeSom(animada, limites = LIMITES_FIG_AUDIO) {
  return animada ? limites.animadaSeg : limites.paradaSeg;
}

/* ───────────────────────────── Mídia ───────────────────────────── */

async function baixar(midia, tipo) {
  const { downloadContentFromMessage } = await import('baileys');
  const stream = await downloadContentFromMessage(midia, tipo === 'sticker' ? 'sticker' : tipo);
  const partes = [];
  let total = 0;
  for await (const parte of stream) {
    total += parte.length;
    if (total > LIMITES_FIG_AUDIO.maxMidiaBytes) throw new Error('arquivo grande demais');
    partes.push(parte);
  }
  return Buffer.concat(partes);
}

function rodar(cmd, args, timeout = 90000) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args);
    let err = '';
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('timeout')); }, timeout);
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (c) => { clearTimeout(t); c === 0 ? resolve() : reject(new Error(err.slice(-300))); });
  });
}

/** Converte qualquer áudio (ou o som de um vídeo) para o formato da figurinha: ogg/opus curto. */
export async function prepararSom(buffer, segundos) {
  const bins = await ensureBinaries();
  const base = path.join(os.tmpdir(), `kyara-figsom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  try {
    fs.writeFileSync(`${base}.in`, buffer);
    await rodar(bins?.ffmpeg || 'ffmpeg', ['-y', '-i', `${base}.in`, '-vn', '-t', String(segundos),
      '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '48k', `${base}.ogg`]);
    const som = fs.readFileSync(`${base}.ogg`);
    if (som.length < 200) throw new Error('áudio vazio');
    return som;
  } finally {
    fs.rmSync(`${base}.in`, { force: true });
    fs.rmSync(`${base}.ogg`, { force: true });
  }
}

let suporte = null;
/** A biblioteca do WhatsApp instalada sabe enviar figurinha com som? */
export async function suportaFigurinhaComSom() {
  if (suporte === null) {
    suporte = await import('baileys/lib/Utils/sticker-sound.js').then(() => true).catch(() => false);
  }
  return suporte;
}

async function criarVisual(visual, { packname, author }) {
  const bruto = await baixar(visual.midia, visual.tipo);
  if (visual.tipo === 'sticker') return { webp: bruto, animada: !!visual.midia.isAnimated };
  const animada = visual.tipo === 'video';
  const webp = await criarFigurinha(bruto, {
    type: animada ? 'video' : 'image', packname, author, duracao: LIMITES_FIG_AUDIO.animadaSeg
  });
  return { webp, animada, bruto };
}

async function enviar(sock, from, info, webp, som) {
  await sock.sendMessage(from, { sticker: webp, sound: som }, { quoted: info });
}

/* ───────────────────────────── Comando ───────────────────────────── */

const pendentes = new Map(); // chat:pessoa → { webp, animada, expira }
const chaveDe = (from, ids) => `${from}:${ids[0] || ''}`;
const idsDe = (info, sender) => {
  const k = info?.key || {};
  return [...new Set([sender, k.participant, k.participantAlt, k.participantPn, k.participantLid].map(numeroDe).filter(Boolean))];
};

export async function handleComandoFigAudio({ sock, info, from, sender, reply, prefix = '/', pushname = '', nomebot = '' }) {
  if (!(await suportaFigurinhaComSom())) {
    return reply('🔊 A figurinha com áudio precisa da versão nova da biblioteca do WhatsApp. Rode "npm install" na hospedagem e reinicie o bot.');
  }
  const { visual, audio } = escolherMidias(info?.message);
  if (!visual) {
    return reply(
      '🔊 *Figurinha com áudio*\n\n' +
      `• Responda a um *vídeo* com ${prefix}figaudio → figurinha animada com o som do vídeo (até 5 segundos).\n` +
      `• Responda a um *áudio* mandando uma foto com ${prefix}figaudio na legenda → figurinha com aquele áudio.\n` +
      `• Responda a uma *foto* ou *figurinha* com ${prefix}figaudio e depois mande o áudio (até 10 segundos).`
    );
  }
  if (visual.tipo === 'video' && Number(visual.midia.seconds) > 60) {
    return reply('🔊 O vídeo é muito longo. Mande um de até 1 minuto (uso só os primeiros 5 segundos).');
  }

  const { webp, animada, bruto } = await criarVisual(visual, { packname: nomebot, author: pushname });
  if (audio) {
    // O som do próprio vídeo reaproveita o arquivo já baixado.
    const origem = audio.tipo === 'video' && bruto ? bruto : await baixar(audio.midia, audio.tipo);
    let som;
    try { som = await prepararSom(origem, limiteDeSom(animada)); }
    catch { return reply('🔊 Esse vídeo não tem som. Responda a um áudio ou mande um áudio depois da foto.'); }
    return enviar(sock, from, info, webp, som);
  }

  const ids = idsDe(info, sender);
  if (pendentes.size > 200) pendentes.delete(pendentes.keys().next().value);
  pendentes.set(chaveDe(from, ids), { webp, animada, ids, expira: Date.now() + LIMITES_FIG_AUDIO.esperaAudioMs });
  return reply(`🔊 Figurinha pronta! Agora mande ou grave o *áudio* (até ${limiteDeSom(animada)} segundos) em até 2 minutos.`);
}

/** Recebe o áudio de quem está com uma figurinha esperando som. */
export async function handleFigAudioMensagem({ sock, info, from, sender }) {
  try {
    if (!pendentes.size || !info?.message || info.key?.fromMe) return;
    const audio = desembrulhar(info.message).audioMessage;
    if (!audio) return;
    const ids = idsDe(info, sender);
    const chave = [...pendentes.keys()].find((k) => k.startsWith(`${from}:`) && pendentes.get(k).ids.some((id) => ids.includes(id)));
    if (!chave) return;
    const pendente = pendentes.get(chave);
    pendentes.delete(chave);
    if (pendente.expira < Date.now()) return;
    const som = await prepararSom(await baixar(audio, 'audio'), limiteDeSom(pendente.animada));
    await enviar(sock, from, info, pendente.webp, som);
  } catch (e) {
    console.error('[FIGURINHA COM ÁUDIO]', e?.message || e);
    await sock.sendMessage(from, { text: '❌ Não consegui colocar esse áudio na figurinha. Tente de novo com outro áudio.' }, { quoted: info }).catch(() => {});
  }
}
