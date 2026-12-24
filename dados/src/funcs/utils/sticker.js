import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import webp from 'node-webpmux';
import axios from 'axios';
import ffmpeg from 'fluent-ffmpeg';
import sharp from 'sharp';
import { ensureBinaries } from '../../utils/binarios.js';

// Usa o ffmpeg que o bot garante sozinho (o do sistema ou o do pacote
// ffmpeg-static). Sem isso, hospedagens sem ffmpeg instalado davam erro.
let ffmpegPronto = null;
async function prepararFfmpeg() {
  if (!ffmpegPronto) {
    ffmpegPronto = ensureBinaries()
      .then((bins) => {
        if (bins?.ffmpeg && bins.ffmpeg !== 'ffmpeg') ffmpeg.setFfmpegPath(bins.ffmpeg);
        if (!bins?.ffmpeg) ffmpegPronto = null;
        return bins?.ffmpeg || null;
      })
      .catch(() => { ffmpegPronto = null; return null; });
  }
  return ffmpegPronto;
}

function ehWebpAnimado(buf) {
  return buf.length > 32 && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP' &&
    buf.slice(0, 4096).includes(Buffer.from('ANIM'));
}

// Converte com o ffmpeg um arquivo de entrada em figurinha webp (512x512, fundo transparente).
function ffmpegParaWebp(entrada, saida, { animado, qualidade, lado = 512, fps = 15, duracao = 9.9 }) {
  const filtro = `scale=${lado}:${lado}:force_original_aspect_ratio=decrease,` +
    `pad=${lado}:${lado}:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba` + (animado ? `,fps=${fps}` : '');
  // Observação: a opção antiga "-vsync" foi removida do ffmpeg novo e
  // derrubava a figurinha de vídeo. O filtro fps já cuida dos quadros.
  const opcoes = ['-vf', filtro, '-c:v', 'libwebp', '-lossless', '0', '-compression_level', '6',
    '-q:v', String(qualidade), '-an'];
  if (animado) opcoes.push('-loop', '0', '-t', String(duracao));
  else opcoes.push('-frames:v', '1');
  return new Promise((resolve, reject) => {
    ffmpeg(entrada).outputOptions(opcoes).format('webp').on('error', reject).on('end', resolve).save(saida);
  });
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Diretório temporário
function ensureTmpDir() {
  const tmpDir = path.join(path.dirname(__filename), "../../../database/tmp");
  if (!fsSync.existsSync(tmpDir)) {
    fsSync.mkdirSync(tmpDir, { recursive: true });
  }
  return tmpDir;
}
function generateTempFileName(ext) {
  const dir = ensureTmpDir();
  return path.join(dir, `${Date.now()}_${Math.floor(Math.random() * 1e6)}.${ext}`);
}

// Download para buffer
async function getBuffer(url) {
  const { data } = await axios.get(url, { responseType: "arraybuffer" });
  if (!data || data.length === 0) throw new Error("Download vazio");
  return Buffer.from(data);
}

// Detecção mínima só para imagens
function detectImageExtension(buf) {
  if (buf.length >= 12) {
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return "png";
    if (buf[0] === 0xFF && buf[1] === 0xD8) return "jpg";
    if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "webp";
  }
  return "jpg";
}

// Converter para WebP (sempre .mp4 para vídeo)
async function convertToWebp(mediaBuffer, isVideo = false, forceSquare = false, duracao = 9.9) {

  if (
    !Buffer.isBuffer(mediaBuffer) ||
    mediaBuffer.length < 10
  ) {
    throw new Error(
      'Buffer de mídia inválido.'
    );
  }

  const MAX_SIZE =
    990000;

  /*
   * ========================================================
   * IMAGEM
   * ========================================================
   */

  if (!isVideo) {
    // Figurinha animada que já vem pronta (ex.: attp): mantém a animação.
    if (ehWebpAnimado(mediaBuffer)) {
      try {
        const animada = await sharp(mediaBuffer, { animated: true })
          .resize({ width: 512, height: 512, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
          .webp({ quality: 60, effort: 4, loop: 0 })
          .toBuffer();
        if (animada.length <= MAX_SIZE) return animada;
      } catch {}
      if (mediaBuffer.length <= MAX_SIZE) return mediaBuffer;
    }

    try {
      let quality = 95;
      let outBuffer = null;
      for (let attempt = 1; attempt <= 7; attempt++) {
        outBuffer = await sharp(mediaBuffer)
          .rotate()
          .ensureAlpha()
          .resize({
            width: 512,
            height: 512,
            fit: 'contain',
            background: { r: 0, g: 0, b: 0, alpha: 0 },
            kernel: sharp.kernel.lanczos3
          })
          .webp({ quality, alphaQuality: 100, effort: 6 })
          .toBuffer();
        if (outBuffer.length <= MAX_SIZE || quality <= 45) break;
        quality = Math.max(45, quality - 10);
      }
      return outBuffer;
    } catch (erroSharp) {
      // Reserva: se o conversor de imagem falhar na hospedagem, usa o ffmpeg.
      console.warn('[STICKER] sharp falhou, usando ffmpeg:', String(erroSharp?.message || erroSharp).slice(0, 150));
      await prepararFfmpeg();
      const tmpIn = generateTempFileName(detectImageExtension(mediaBuffer));
      const tmpOut = generateTempFileName('webp');
      await fs.writeFile(tmpIn, mediaBuffer);
      try {
        await ffmpegParaWebp(tmpIn, tmpOut, { animado: false, qualidade: 80 });
        return await fs.readFile(tmpOut);
      } finally {
        await fs.unlink(tmpIn).catch(() => {});
        await fs.unlink(tmpOut).catch(() => {});
      }
    }
  }

  /*
   * ========================================================
   * VÍDEO
   * ========================================================
   */

  await prepararFfmpeg();
  const tmpIn = generateTempFileName('mp4');
  await fs.writeFile(tmpIn, mediaBuffer);

  try {
    // Começa em boa qualidade e vai reduzindo até caber no limite do WhatsApp.
    const tentativas = [
      { lado: 512, fps: 15, qualidade: 50 },
      { lado: 512, fps: 12, qualidade: 35 },
      { lado: 384, fps: 12, qualidade: 35 },
      { lado: 320, fps: 12, qualidade: 30 },
      { lado: 320, fps: 10, qualidade: 20 },
      { lado: 256, fps: 10, qualidade: 15 },
      { lado: 200, fps: 8, qualidade: 10 }
    ];
    let outBuffer = null;
    for (const t of tentativas) {
      const tmpOut = generateTempFileName('webp');
      try {
        await ffmpegParaWebp(tmpIn, tmpOut, { animado: true, duracao, ...t });
        outBuffer = await fs.readFile(tmpOut);
      } finally {
        await fs.unlink(tmpOut).catch(() => {});
      }
      if (outBuffer.length <= MAX_SIZE) break;
    }
    if (!outBuffer || outBuffer.length < 100) throw new Error('Não consegui converter o vídeo em figurinha.');
    return outBuffer;
  } finally {
    await fs.unlink(tmpIn).catch(() => {});
  }
}

// Escrever EXIF
async function writeExif(webpBuffer, metadata) {
  try {
    const img = new webp.Image();
    await img.load(webpBuffer);
    const json = {
      "sticker-pack-id": "https://github.com/bakizinho/BKkyara-",
      "sticker-pack-name": metadata.packname || "",
      "sticker-pack-publisher": metadata.author || "",
      "emojis":["KyaraBot"]
    };
    const exifAttr = Buffer.from([
      0x49, 0x49, 0x2A, 0x00,
      0x08, 0x00, 0x00, 0x00,
      0x01, 0x00, 0x41, 0x57,
      0x07, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x16, 0x00,
      0x00, 0x00
    ]);
    const jsonBuff = Buffer.from(JSON.stringify(json), "utf-8");
    const exif = Buffer.concat([exifAttr, jsonBuff]);
    exif.writeUIntLE(jsonBuff.length, 14, 4);
    img.exif = exif;
    return await img.save(null);
  } catch (e) {
    return webpBuffer;
  }
}

// Resolver input
async function resolveInputToBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (typeof input === "string") {
    if (/^data:.*?;base64,/i.test(input)) {
      return Buffer.from(input.split(",")[1], "base64");
    }
    if (/^https?:\/\//i.test(input)) {
      return await getBuffer(input);
    }
    return await fs.readFile(input);
  }
  if (input && typeof input === "object" && input.url) {
    return await getBuffer(input.url);
  }
  throw new Error("Entrada de sticker inválida");
}

/**
 * Envia sticker
 */
const sendSticker = async (nazu, jid, {
  sticker: input,
  type = "image",
  packname = "",
  author = "",
  forceSquare = false
}, { quoted } = {}) => {
  if (!["image", "video"].includes(type)) {
    throw new Error('Tipo deve ser "image" ou "video"');
  }
  const buffer = await resolveInputToBuffer(input);
  if (!buffer || buffer.length < 10) {
    throw new Error("Buffer inválido/vazio");
  }

  let webpBuffer = await convertToWebp(buffer, type === "video", forceSquare);

  if (packname || author) {
    webpBuffer = await writeExif(webpBuffer, { packname, author });
  }

  await nazu.sendMessage(jid, { sticker: webpBuffer }, { quoted });
  return webpBuffer;
};

/**
 * Cria a figurinha (webp com nome do pacote e autor) sem enviar.
 * `duracao` limita a figurinha animada, em segundos.
 */
const criarFigurinha = async (input, { type = 'image', packname = '', author = '', duracao = 9.9 } = {}) => {
  const buffer = await resolveInputToBuffer(input);
  if (!buffer || buffer.length < 10) throw new Error('Buffer inválido/vazio');
  const webpBuffer = await convertToWebp(buffer, type === 'video', true, duracao);
  return packname || author ? writeExif(webpBuffer, { packname, author }) : webpBuffer;
};

export { sendSticker, criarFigurinha };
