// 🎙️ KYARA — VOZ ÚNICA
//
// Toda resposta em áudio da Kyara nos grupos sai daqui, com a mesma voz do
// áudio do menu (dados/midias/menu-voz.ogg): feminina, jovem e aguda, com a
// nota média por volta de 290 Hz.
//
// Caminho de cada fala:
// 1) o texto passa pelo filtro de preparar-texto.js (risadas, emojis, símbolos);
// 2) a voz principal (Gradium) gera o áudio quando há chave configurada;
//    sem chave, ou se ela falhar, entra a voz de reserva (sem chave);
// 3) o áudio é afinado para o tom do menu e convertido para mensagem de voz
//    do WhatsApp (ogg/opus).
//
// Ajustes sem mexer no código (variáveis de ambiente):
//   KYARA_VOZ_TOM_HZ   nota média desejada (padrão 290)
//   KYARA_VOZ_TOM      quanto a voz de reserva sobe de tom (padrão 1.2)
//   KYARA_VOZ_RITMO    ritmo final da fala (padrão 0.98)
//   KYARA_VOZ_BRILHO   reforço de agudos em dB, 0 desliga (padrão 2)

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { ensureBinaries } from '../../utils/binarios.js';
import { sintetizarGradiumWav, gradiumConfigurado } from './ler.js';
import { prepararTextoParaVoz } from './preparar-texto.js';

const numero = (valor, padrao, min, max) => {
  const n = Number(valor);
  return Number.isFinite(n) && n >= min && n <= max ? n : padrao;
};

/** Nota média do áudio do menu, usada como alvo para as vozes geradas na hora. */
export const TOM_ALVO_HZ = numero(process.env.KYARA_VOZ_TOM_HZ, 290, 180, 400);
/** Quanto a voz de reserva sobe de tom: 1.20 dá o tom do áudio do menu. */
export const TOM_DA_VOZ = numero(process.env.KYARA_VOZ_TOM, 1.2, 0.8, 1.5);
export const RITMO_DA_VOZ = numero(process.env.KYARA_VOZ_RITMO, 0.98, 0.7, 1.3);
export const BRILHO_DA_VOZ = numero(process.env.KYARA_VOZ_BRILHO, 2, 0, 6);
/** Limites do ajuste automático: acima de 1.3 a voz deixa de soar natural. */
export const LIMITES_DO_TOM = { min: 1, max: 1.3 };

function rodar(cmd, args, { timeout = 60000, binario = false } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args);
    const saida = [];
    let erro = '';
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('timeout')); }, timeout);
    p.stdout.on('data', (d) => { saida.push(d); });
    p.stderr.on('data', (d) => { erro = (erro + d).slice(-600); });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (c) => {
      clearTimeout(t);
      if (c !== 0) return reject(new Error(erro.slice(-300) || `código ${c}`));
      const tudo = Buffer.concat(saida);
      return resolve(binario ? tudo : tudo.toString());
    });
  });
}

async function caminhoDoFfmpeg() {
  const bins = await ensureBinaries().catch(() => null);
  return bins?.ffmpeg || 'ffmpeg';
}

/** Divide um texto longo em pedaços de até `limite` letras, sem cortar palavras. */
export function dividirParaVoz(texto, limite = 190) {
  const pedacos = [];
  let atual = '';
  for (const palavra of String(texto || '').replace(/\s+/g, ' ').trim().split(' ')) {
    if (!palavra) continue;
    if (atual && `${atual} ${palavra}`.length > limite) { pedacos.push(atual); atual = ''; }
    atual = atual ? `${atual} ${palavra}` : palavra.slice(0, limite);
    if (/[.!?]$/.test(palavra) && atual.length > limite * 0.6) { pedacos.push(atual); atual = ''; }
  }
  if (atual) pedacos.push(atual);
  return pedacos.slice(0, 6);
}

/**
 * Mede a nota média (em Hz) de uma fala. `amostras` é o som em 16 bits, mono.
 * Devolve 0 quando não dá para medir (silêncio, áudio curto demais).
 */
export function medirTomHz(amostras, taxa = 16000) {
  const janela = Math.round(taxa * 0.04);
  const menor = Math.floor(taxa / 500); // 500 Hz
  const maior = Math.ceil(taxa / 120);  // 120 Hz
  const notas = [];
  for (let inicio = 0; inicio + janela <= amostras.length; inicio += janela >> 1) {
    let media = 0;
    for (let i = 0; i < janela; i += 1) media += amostras[inicio + i];
    media /= janela;
    let energia = 0;
    for (let i = 0; i < janela; i += 1) { const v = amostras[inicio + i] - media; energia += v * v; }
    if (Math.sqrt(energia / janela) < 500) continue; // silêncio
    let melhor = 0;
    let atraso = 0;
    for (let k = menor; k <= maior; k += 1) {
      let soma = 0;
      for (let i = 0; i + k < janela; i += 1) soma += (amostras[inicio + i] - media) * (amostras[inicio + i + k] - media);
      if (soma > melhor) { melhor = soma; atraso = k; }
    }
    if (atraso && melhor / energia > 0.5) notas.push(taxa / atraso);
  }
  if (notas.length < 5) return 0;
  notas.sort((a, b) => a - b);
  return notas[notas.length >> 1];
}

/** Quanto subir o tom para a fala chegar na nota do menu, dentro dos limites. */
export function fatorParaTomAlvo(tomMedidoHz, alvoHz = TOM_ALVO_HZ, limites = LIMITES_DO_TOM) {
  if (!tomMedidoHz || tomMedidoHz <= 0) return 1;
  return Math.min(limites.max, Math.max(limites.min, Number((alvoHz / tomMedidoHz).toFixed(3))));
}

/** Filtro de som: sobe o tom, acerta o ritmo e dá um leve brilho de voz jovem. */
export function filtroDaVoz({ tom = TOM_DA_VOZ, ritmo = RITMO_DA_VOZ, brilho = BRILHO_DA_VOZ } = {}) {
  const partes = ['aresample=48000'];
  if (Math.abs(tom - 1) > 0.005) partes.push(`asetrate=48000*${tom}`, 'aresample=48000');
  if (Math.abs(ritmo - 1) > 0.005) partes.push(`atempo=${Number(ritmo.toFixed(3))}`);
  if (brilho > 0) partes.push('highpass=f=90', `equalizer=f=3400:width_type=o:width=1.4:g=${brilho}`, 'alimiter=limit=0.95');
  return partes.join(',');
}

async function medirTomDoArquivo(ffmpeg, arquivo) {
  try {
    const pcm = await rodar(ffmpeg, ['-v', 'error', '-i', arquivo, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { binario: true });
    return medirTomHz(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1), 16000);
  } catch {
    return 0;
  }
}

async function converterParaVoz(ffmpeg, entrada, saida, ajuste) {
  const args = (filtro) => ['-y', '-v', 'error', '-i', entrada, '-af', filtro, '-ac', '1', '-ar', '48000',
    '-c:a', 'libopus', '-b:a', '48k', '-vbr', 'on', '-application', 'voip', saida];
  try {
    await rodar(ffmpeg, args(filtroDaVoz(ajuste)));
  } catch {
    // ffmpeg antigo sem os filtros de brilho: gera só com tom e ritmo.
    await rodar(ffmpeg, args(filtroDaVoz({ ...ajuste, brilho: 0 })));
  }
  return fs.readFileSync(saida);
}

const arquivoTemporario = () => path.join(os.tmpdir(), `kyara-voz-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

/** Voz principal (Gradium), afinada sozinha para a nota do áudio do menu. */
async function gerarVozPrincipal(textoPronto) {
  const wav = await sintetizarGradiumWav(textoPronto);
  const ffmpeg = await caminhoDoFfmpeg();
  const base = arquivoTemporario();
  try {
    fs.writeFileSync(`${base}.wav`, wav);
    const tom = fatorParaTomAlvo(await medirTomDoArquivo(ffmpeg, `${base}.wav`));
    // Subir o tom acelera a fala na mesma medida; o ritmo devolve a velocidade natural.
    return await converterParaVoz(ffmpeg, `${base}.wav`, `${base}.ogg`, { tom, ritmo: 1 / tom });
  } finally {
    fs.rmSync(`${base}.wav`, { force: true });
    fs.rmSync(`${base}.ogg`, { force: true });
  }
}

/** Voz de reserva (sem chave), no mesmo tom do áudio do menu. Recebe o texto já filtrado. */
async function gerarVozReservaPronta(textoPronto) {
  const partes = [];
  for (const pedaco of dividirParaVoz(textoPronto)) {
    const url = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=pt-BR&q=' + encodeURIComponent(pedaco);
    const resposta = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36' },
      signal: AbortSignal.timeout(15000)
    });
    if (!resposta.ok) throw new Error(`voz reserva: HTTP ${resposta.status}`);
    partes.push(Buffer.from(await resposta.arrayBuffer()));
  }
  const mp3 = Buffer.concat(partes);
  if (mp3.length < 1000) throw new Error('voz reserva: áudio vazio');
  const ffmpeg = await caminhoDoFfmpeg();
  const base = arquivoTemporario();
  try {
    fs.writeFileSync(`${base}.mp3`, mp3);
    return await converterParaVoz(ffmpeg, `${base}.mp3`, `${base}.ogg`, { tom: TOM_DA_VOZ, ritmo: RITMO_DA_VOZ });
  } finally {
    fs.rmSync(`${base}.mp3`, { force: true });
    fs.rmSync(`${base}.ogg`, { force: true });
  }
}

function textoPronto(texto) {
  const pronto = prepararTextoParaVoz(texto);
  if (!pronto) throw new Error('Texto vazio.');
  return pronto;
}

/** Voz de reserva a partir do texto cru (passa pelo filtro). */
export async function gerarVozReserva(texto) {
  return gerarVozReservaPronta(textoPronto(texto));
}

/**
 * Gera a fala da Kyara: devolve o áudio em ogg/opus, pronto para enviar como
 * mensagem de voz. Lança erro quando não sobra texto para falar (por exemplo,
 * mensagem só de emojis) ou quando nenhuma voz respondeu.
 */
export async function gerarVozKyara(texto) {
  const pronto = textoPronto(texto);
  if (gradiumConfigurado()) {
    try {
      return await gerarVozPrincipal(pronto);
    } catch (erro) {
      console.error('[VOZ] Voz principal falhou, usando a de reserva:', String(erro?.message || erro).slice(0, 160));
    }
  }
  return gerarVozReservaPronta(pronto);
}

export { prepararTextoParaVoz };
export default gerarVozKyara;
