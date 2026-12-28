/*
 * ============================================================
 * 🎵 KYARA PLAY — versão refeita
 *
 *   /play  <nome ou link>   → envia a música (áudio)
 *   /video <nome ou link>   → envia o vídeo (mp4)
 *
 * Não depende de nada instalado na hospedagem:
 *   1. yt-dlp (baixado sozinho em dados/bin) com vários clientes
 *   2. Conversor externo (música) e servidores intermediários
 *      (Piped) — baixam o arquivo por eles, então funcionam mesmo
 *      com o IP da hospedagem bloqueado
 *   3. API pública de reserva
 *   4. @distube/ytdl-core
 *   5. SoundCloud (só para música) quando o YouTube falha de vez
 *
 * Quando o YouTube bloqueia o IP da hospedagem, o bot lembra disso
 * por 30 minutos e vai direto para os caminhos alternativos.
 *
 * Opcional: um "cookies.txt" (formato Netscape) dentro da pasta
 * "dados/" faz o yt-dlp voltar a funcionar direto no YouTube.
 * ============================================================
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { AsyncLocalStorage } from 'async_hooks';
import { fileURLToPath } from 'url';
import ytSearch from 'yt-search';

import { ensureBinaries } from '../utils/binarios.js';
import { blocoDetalhes } from '../menus/_detalhes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const COOKIES_FILE = path.resolve(__dirname, '..', '..', 'cookies.txt');
const TMP_ROOT = path.join(os.tmpdir(), 'kyara-play');

/* Limites (ajuste se quiser) */
const MAX_AUDIO_SECONDS = 60 * 60;        // 1 hora
const MAX_VIDEO_SECONDS = 25 * 60;        // 25 minutos
const MAX_VIDEO_INLINE_BYTES = 90 * 1024 * 1024;
const MAX_FILE_BYTES = 180 * 1024 * 1024;
const ATTEMPT_TIMEOUT_MS = 180 * 1000;

const AUDIO_COMMANDS = new Set([
  'play', 'p', 'musica', 'tocar', 'mp3',
  'ytmp3', 'playaudio', 'playmp3'
]);

const VIDEO_COMMANDS = new Set([
  'video', 'vídeo', 'mp4', 'playvid', 'playvideo',
  'ytmp4', 'playmp4', 'ytvideo'
]);

const YT_CLIENTS = [
  null, 'tv', 'mweb', 'web_embedded', 'tv_simply', 'web_safari', 'android_vr'
];

/* Servidores intermediários, tentados em ordem. */
const PIPED_APIS = [
  'https://api.piped.private.coffee',
  'https://pipedapi.ducks.party',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.leptons.xyz'
];

const BLOCKED_PATTERN =
  /sign in|not a bot|cookies|429|too many requests|login required|confirm your age/i;

/* Depois de um bloqueio, pula o yt-dlp direto por este tempo. */
const BLOCK_MEMORY_MS = 30 * 60 * 1000;

let youtubeBlockedUntil = 0;

/* O caminho que funcionou por último é tentado primeiro (resposta mais rápida). */
const lastGoodMethod = {};
const GOOD_METHOD_MEMORY_MS = 6 * 60 * 60 * 1000;
const GOOD_METHOD_FILE = path.resolve(__dirname, '..', '..', 'database', 'play-metodo.json');

try {
  Object.assign(lastGoodMethod, JSON.parse(fs.readFileSync(GOOD_METHOD_FILE, 'utf8')));
} catch {}

function lembrarMetodo(kind, name) {
  /* O SoundCloud é lembrado por menos tempo, para o YouTube voltar a ser tentado. */
  const memoria = name === 'soundcloud' ? BLOCK_MEMORY_MS : GOOD_METHOD_MEMORY_MS;

  lastGoodMethod[kind] = { name, until: Date.now() + memoria };

  try {
    fs.mkdirSync(path.dirname(GOOD_METHOD_FILE), { recursive: true });
    fs.writeFileSync(GOOD_METHOD_FILE, JSON.stringify(lastGoodMethod));
  } catch {}
}

/*
 * Corrida entre os caminhos de download: eles começam com alguns segundos
 * de diferença e o primeiro que terminar vence. Os outros são cancelados.
 */
const corrida = new AsyncLocalStorage();

/* De quantos em quantos segundos um novo caminho entra na corrida. */
export const INTERVALO_LARGADA_MS = 3000;

/* A partir deste tempo, a música achada no SoundCloud já pode ser enviada. */
export const ESPERA_MAXIMA_YOUTUBE_MS = 10000;

/* Música: passou disso, o bot desiste e avisa, em vez de ficar calado. */
export const PRAZO_AUDIO_MS = 55000;

function sinalDaCorrida() {
  return corrida.getStore()?.signal || null;
}

function sinalComLimite(ms) {
  const sinais = [AbortSignal.timeout(ms)];
  const daCorrida = sinalDaCorrida();

  if (daCorrida) sinais.push(daCorrida);

  return sinais.length > 1 ? AbortSignal.any(sinais) : sinais[0];
}

export function ordenarMetodos(methods, preferido) {
  if (!preferido) return methods;
  return [
    ...methods.filter(([name]) => name === preferido),
    ...methods.filter(([name]) => name !== preferido)
  ];
}

/* Para testes: KYARA_PLAY_SKIP="yt-dlp,reserva" desliga métodos. */
const SKIPPED_METHODS = new Set(
  String(process.env.KYARA_PLAY_SKIP || '')
    .split(',')
    .map(name => name.trim().toLowerCase())
    .filter(Boolean)
);

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const inFlight = new Set();

export function ehComandoKyaraPlay(command) {
  const cmd = String(command || '').toLowerCase();

  return AUDIO_COMMANDS.has(cmd) || VIDEO_COMMANDS.has(cmd);
}

/* ---------------------------------------------------------- */
/* utilidades                                                  */
/* ---------------------------------------------------------- */

function extractVideoId(text) {
  const value = String(text || '').trim();

  const match = value.match(
    /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/|v\/)|music\.youtube\.com\/watch\?(?:.*&)?v=)([A-Za-z0-9_-]{11})/i
  );

  return match ? match[1] : null;
}

function formatDuration(totalSeconds) {
  const total = Math.max(0, Math.round(Number(totalSeconds) || 0));

  if (!total) return 'ao vivo / desconhecida';

  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;

  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

function formatViews(views) {
  const n = Number(views) || 0;

  if (n >= 1e9) return (n / 1e9).toFixed(1).replace('.0', '') + ' bi';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.0', '') + ' mi';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace('.0', '') + ' mil';

  return String(n);
}

function formatSize(bytes) {
  return (Number(bytes || 0) / 1024 / 1024).toFixed(1) + ' MB';
}

function safeFileName(name, ext) {
  const base =
    String(name || 'kyara')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100) || 'kyara';

  return `${base}.${ext}`;
}

function makeTempDir() {
  const dir = path.join(
    TMP_ROOT,
    `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );

  fs.mkdirSync(dir, { recursive: true });

  return dir;
}

function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
}

/* Remove sobras antigas (bot reiniciado no meio de um download). */
function cleanOldTemp() {
  try {
    if (!fs.existsSync(TMP_ROOT)) return;

    const limit = Date.now() - 30 * 60 * 1000;

    for (const entry of fs.readdirSync(TMP_ROOT)) {
      const full = path.join(TMP_ROOT, entry);

      try {
        if (fs.statSync(full).mtimeMs < limit) removeDir(full);
      } catch {}
    }
  } catch {}
}

function run(command, args, timeoutMs = ATTEMPT_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stderr = '';
    let finished = false;

    const cancelamento = sinalDaCorrida();
    const aoCancelar = () => {
      if (finished) return;

      finished = true;
      clearTimeout(timer);

      try {
        child.kill('SIGKILL');
      } catch {}

      reject(new Error('cancelado'));
    };

    if (cancelamento?.aborted) setImmediate(aoCancelar);
    else cancelamento?.addEventListener('abort', aoCancelar, { once: true });

    const timer = setTimeout(() => {
      if (finished) return;

      finished = true;

      try {
        child.kill('SIGKILL');
      } catch {}

      reject(new Error('tempo esgotado'));
    }, timeoutMs);

    child.stdout?.on('data', () => {});

    child.stderr?.on('data', chunk => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });

    child.on('error', error => {
      if (finished) return;

      finished = true;
      clearTimeout(timer);
      reject(error);
    });

    child.on('close', code => {
      if (finished) return;

      finished = true;
      clearTimeout(timer);

      if (code === 0) resolve();
      else {
        const line =
          stderr
            .split('\n')
            .map(l => l.trim())
            .filter(l => /^ERROR/i.test(l))
            .pop() ||
          stderr.trim().split('\n').pop() ||
          `código ${code}`;

        reject(new Error(line.slice(0, 300)));
      }
    });
  });
}

function findOutput(dir, extensions) {
  const files =
    fs.readdirSync(dir)
      .filter(name => !name.endsWith('.part') && !name.endsWith('.ytdl'))
      .map(name => {
        const full = path.join(dir, name);

        return { full, size: fs.statSync(full).size };
      })
      .filter(file => file.size > 10 * 1024);

  for (const ext of extensions) {
    const found = files.find(file => file.full.toLowerCase().endsWith('.' + ext));

    if (found) return found.full;
  }

  return null;
}

/* ---------------------------------------------------------- */
/* pesquisa                                                    */
/* ---------------------------------------------------------- */

async function resolveVideo(query) {
  const id = extractVideoId(query);

  if (id) {
    try {
      const video = await ytSearch({ videoId: id });

      if (video?.videoId) {
        return {
          id: video.videoId,
          title: video.title || 'Vídeo do YouTube',
          author: video.author?.name || 'YouTube',
          seconds: Number(video.seconds || video.duration?.seconds || 0),
          views: video.views || 0,
          ago: video.ago || video.uploadDate || '',
          thumbnail:
            video.thumbnail ||
            `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
        };
      }
    } catch {}

    return {
      id,
      title: 'Vídeo do YouTube',
      author: 'YouTube',
      seconds: 0,
      views: 0,
      ago: '',
      thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
    };
  }

  const result = await ytSearch(String(query));
  const videos = Array.isArray(result?.videos) ? result.videos : [];

  const video =
    videos.find(v => Number(v.seconds) > 0) ||
    videos[0];

  if (!video?.videoId) return null;

  return {
    id: video.videoId,
    title: video.title || 'Sem título',
    author: video.author?.name || 'YouTube',
    seconds: Number(video.seconds || 0),
    views: video.views || 0,
    ago: video.ago || '',
    thumbnail:
      video.thumbnail ||
      `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`
  };
}

/* ---------------------------------------------------------- */
/* download — 1) yt-dlp                                        */
/* ---------------------------------------------------------- */

async function downloadWithYtDlp(video, kind, dir, bins) {
  if (!bins.ytdlp) throw new Error('yt-dlp indisponível');

  const url = `https://www.youtube.com/watch?v=${video.id}`;
  const hasCookies = fs.existsSync(COOKIES_FILE);

  if (!hasCookies && Date.now() < youtubeBlockedUntil) {
    throw new Error('pulado: IP bloqueado pelo YouTube (not a bot)');
  }
  const ffmpegOk = Boolean(bins.ffmpeg);

  const base = [
    '--no-playlist',
    '--no-warnings',
    '--no-progress',
    '--no-part',
    '--force-ipv4',
    '--retries', '2',
    '--fragment-retries', '2',
    '--socket-timeout', '20',
    /* Baixa em pedaços paralelos: o YouTube não segura a velocidade. */
    '--concurrent-fragments', '4',
    '--http-chunk-size', '10M',
    '--max-filesize', '200M',
    '-o', path.join(dir, '%(id)s.%(ext)s')
  ];

  if (ffmpegOk && bins.ffmpeg !== 'ffmpeg') {
    base.push('--ffmpeg-location', bins.ffmpeg);
  }

  if (kind === 'audio') {
    /* Baixa o áudio pronto (m4a). Converter para MP3 só atrasava o envio. */
    base.push(
      '-f',
      ffmpegOk
        ? '140/bestaudio[ext=m4a]/bestaudio/18/best'
        : '140/bestaudio[ext=m4a]/18'
    );
  } else if (ffmpegOk) {
    base.push(
      '-f',
      '18/best[ext=mp4][height<=480][vcodec^=avc1]/' +
      'bestvideo[ext=mp4][height<=480][vcodec^=avc1]+bestaudio[ext=m4a]/' +
      'best[ext=mp4][height<=720]/best[height<=720]/best',
      '--merge-output-format', 'mp4'
    );
  } else {
    base.push('-f', '18/best[ext=mp4][height<=480]/best[ext=mp4]');
  }

  /* Com cookies, o cliente padrão é o que mais funciona. */
  const clients = hasCookies ? [null, ...YT_CLIENTS.filter(Boolean)] : YT_CLIENTS;

  let lastError = null;
  let bloqueios = 0;

  for (const client of clients) {
    if (sinalDaCorrida()?.aborted) throw new Error('cancelado');

    const args = [...base];

    if (client) {
      args.push('--extractor-args', `youtube:player_client=${client}`);
    }

    if (hasCookies) {
      args.push('--cookies', COOKIES_FILE);
    }

    args.push(url);

    try {
      await run(bins.ytdlp, args);

      const file =
        kind === 'audio'
          ? findOutput(dir, ['mp3', 'm4a', 'mp4', 'webm', 'opus'])
          : findOutput(dir, ['mp4', 'mkv', 'webm']);

      if (file) return file;

      lastError = new Error('arquivo não gerado');
    } catch (error) {
      lastError = error;
    }

    /* Limpa restos antes da próxima tentativa. */
    for (const name of fs.readdirSync(dir)) {
      try {
        fs.rmSync(path.join(dir, name), { force: true });
      } catch {}
    }

    /* Dois "não é um robô" seguidos = IP bloqueado: os outros clientes só atrasam. */
    if (!hasCookies && /not a bot/i.test(String(lastError?.message || ''))) {
      bloqueios += 1;
      if (bloqueios >= 2) break;
    }
  }

  if (!hasCookies && BLOCKED_PATTERN.test(String(lastError?.message || ''))) {
    youtubeBlockedUntil = Date.now() + BLOCK_MEMORY_MS;

    console.log(
      '[KYARA PLAY] 🚧 YouTube bloqueou este IP. Usando os caminhos ' +
      'alternativos pelos próximos 30 minutos.'
    );
  }

  throw lastError || new Error('yt-dlp falhou');
}

/* ---------------------------------------------------------- */
/* download — 2) servidores intermediários (Piped)             */
/* ---------------------------------------------------------- */

function clearDir(dir) {
  for (const name of fs.readdirSync(dir)) {
    try {
      fs.rmSync(path.join(dir, name), { force: true, recursive: true });
    } catch {}
  }
}

function pipedCandidates(data, kind) {
  const list = [];
  const videos = Array.isArray(data?.videoStreams) ? data.videoStreams : [];
  const audios = Array.isArray(data?.audioStreams) ? data.audioStreams : [];

  const isFile = stream =>
    stream?.url &&
    !/mpegurl|dash/i.test(String(stream.mimeType || '')) &&
    !/\.m3u8/i.test(String(stream.url));

  if (kind === 'audio') {
    audios
      .filter(stream => isFile(stream) && /audio\/mp4/i.test(stream.mimeType || ''))
      .sort(
        (a, b) =>
          Math.abs((a.bitrate || 0) - 130000) -
          Math.abs((b.bitrate || 0) - 130000)
      )
      .slice(0, 2)
      .forEach(stream => list.push({ url: stream.url, ext: 'm4a' }));
  }

  /* Vídeo com áudio junto (360p). Para música, o áudio é extraído. */
  videos
    .filter(
      stream =>
        isFile(stream) &&
        stream.videoOnly === false &&
        /video\/mp4/i.test(stream.mimeType || '')
    )
    .sort((a, b) => (Number(a.itag) === 18 ? -1 : 0) - (Number(b.itag) === 18 ? -1 : 0))
    .forEach(stream => list.push({ url: stream.url, ext: 'mp4' }));

  return list;
}

async function downloadWithPiped(video, kind, dir) {
  let lastError = null;

  for (const api of PIPED_APIS) {
    try {
      const response = await fetch(`${api}/streams/${video.id}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: sinalComLimite(20000)
      });

      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const data = await response.json();

      if (data?.error) {
        throw new Error(String(data.message || data.error).slice(0, 120));
      }

      const candidates = pipedCandidates(data, kind);

      if (!candidates.length) throw new Error('sem formato compatível');

      for (const candidate of candidates) {
        try {
          return await downloadToFile(
            candidate.url,
            path.join(dir, `${video.id}.${candidate.ext}`)
          );
        } catch (error) {
          lastError = error;
          clearDir(dir);
        }
      }
    } catch (error) {
      lastError = error;
    }
  }

  throw new Error(
    'servidores intermediários: ' + (lastError?.message || 'falharam')
  );
}

/* ---------------------------------------------------------- */
/* download — 2b) conversor externo (só música)                */
/* O servidor deles baixa e converte; o bot recebe o MP3 pronto, */
/* então funciona com o IP da hospedagem bloqueado.            */
/* ---------------------------------------------------------- */

async function downloadWithConverter(video, dir) {
  return await downloadToFile(
    'https://multimp3.vercel.app/api/download',
    path.join(dir, `${video.id}.mp3`),
    { 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    {
      method: 'POST',
      body: JSON.stringify({
        url: `https://www.youtube.com/watch?v=${video.id}`,
        quality: '128'
      }),
      expectType: /audio|octet-stream/i
    }
  );
}

/* ---------------------------------------------------------- */
/* download — 2c) espelho (vídeo e música)                     */
/* Outro servidor baixa o vídeo e entrega o arquivo. Ele vem em */
/* um formato que o WhatsApp não toca, então é convertido aqui. */
/* ---------------------------------------------------------- */

async function downloadWithMirror(video, kind, dir, bins) {
  if (!bins.ffmpeg) throw new Error('espelho precisa do ffmpeg');

  const source = `https://www.youtube.com/watch?v=${video.id}`;

  const response = await fetch(
    'https://prexzyapis.com/download/ytdlv6?url=' + encodeURIComponent(source),
    {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: sinalComLimite(90000)
    }
  );

  if (!response.ok) throw new Error(`espelho HTTP ${response.status}`);

  const data = await response.json();
  const downloads = Array.isArray(data?.data?.downloads) ? data.data.downloads : [];

  const chosen =
    downloads.find(item => item?.url && item.type === 'video') ||
    downloads.find(item => item?.url);

  if (!chosen) throw new Error('espelho sem link');

  /* Links diretos do YouTube não servem: o IP bloqueado é recusado. */
  if (/googlevideo\.com/i.test(chosen.url)) {
    throw new Error('espelho devolveu link direto do YouTube');
  }

  const raw = await downloadToFile(
    chosen.url,
    path.join(dir, `${video.id}.orig.mp4`),
    {},
    { expectType: /video|audio|octet-stream/i }
  );

  /* Para música, o toMp3 extrai o áudio depois. */
  if (kind === 'audio') return raw;

  const output = path.join(dir, `${video.id}.mp4`);

  await run(
    bins.ffmpeg,
    [
      '-y', '-loglevel', 'error',
      '-i', raw,
      '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', 'scale=-2:480',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart',
      output
    ],
    8 * 60 * 1000
  );

  try {
    fs.rmSync(raw, { force: true });
  } catch {}

  if (!fs.existsSync(output) || fs.statSync(output).size < 10 * 1024) {
    throw new Error('espelho: conversão falhou');
  }

  return output;
}

/* ---------------------------------------------------------- */
/* download — 5) SoundCloud (só música)                        */
/* ---------------------------------------------------------- */

function musicQuery(video) {
  const title =
    String(video.title || '')
      .replace(/[\[(【][^\])】]*[\])】]/g, ' ')
      .replace(/\b(official|oficial|video|v[ií]deo|clipe|lyrics?|letra|audio|[áa]udio|hd|4k|remaster(ed)?)\b/gi, ' ')
      .replace(/[|"]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const author =
    String(video.author || '')
      .replace(/\s*-\s*topic$/i, '')
      .replace(/vevo$/i, '')
      .trim();

  if (!title) return '';

  if (/ - /.test(title) || !author || author === 'YouTube') return title;

  if (title.toLowerCase().includes(author.toLowerCase())) return title;

  return `${author} ${title}`;
}

/* Versões que só servem se a pessoa pediu (ou se não houver outra). */
const OUTRAS_VERSOES =
  'remix|rmx| mix|cover|karaok|playback|instrumental|funk|pisadinha|arrocha|pancad|com grave|meganejo|extended|mashup|slowed|sped|speed|8d';

/** Tentativas de busca no SoundCloud: primeiro a versão original, depois o que foi pedido. */
export function buscasSoundCloud(video) {
  const titulo = musicQuery(video);
  const pedido = extractVideoId(video.busca) ? '' : String(video.busca || '').trim();
  const pediuOutra = new RegExp(OUTRAS_VERSOES, 'i').test(`${pedido} ${video.title || ''}`);
  const tentativas = [];

  if (titulo) tentativas.push({ query: titulo, soOriginal: !pediuOutra });
  if (pedido && !pediuOutra) tentativas.push({ query: pedido, soOriginal: true });
  if (pedido || titulo) tentativas.push({ query: pedido || titulo, soOriginal: false });

  return tentativas;
}

async function downloadFromSoundCloud(video, dir, bins) {
  if (!bins.ytdlp) throw new Error('yt-dlp indisponível');

  const tentativas = buscasSoundCloud(video);

  if (!tentativas.length) throw new Error('sem título para procurar');

  /* Só aceita faixa completa (evita as prévias de 30 segundos). */
  const seconds = Number(video.seconds) || 0;

  const duracao = seconds
    ? `duration>${Math.floor(seconds * 0.7)} & duration<${Math.ceil(seconds * 1.4)}`
    : 'duration>60 & duration<1200';

  let runError = null;

  for (const { query, soOriginal } of tentativas) {
    if (sinalDaCorrida()?.aborted) throw new Error('cancelado');

    const args = [
      '--no-warnings',
      '--no-progress',
      '--no-part',
      '--ignore-errors',
      '--retries', '2',
      '--socket-timeout', '10',
      '--concurrent-fragments', '4',
      '--max-filesize', '200M',
      '--match-filter', soOriginal ? `${duracao} & title!~='(?i)${OUTRAS_VERSOES}'` : duracao,
      '--max-downloads', '1',
      /* O arquivo vem pronto (mp3/m4a): converter só atrasava o envio. */
      '-f', 'bestaudio[protocol^=http]/bestaudio',
      '-o', path.join(dir, 'sc-%(id)s.%(ext)s')
    ];

    if (bins.ffmpeg && bins.ffmpeg !== 'ffmpeg') {
      args.push('--ffmpeg-location', bins.ffmpeg);
    }

    args.push(`scsearch10:${query}`);

    try {
      await run(bins.ytdlp, args, 30000);
    } catch (error) {
      /* O yt-dlp sai com "erro" ao atingir --max-downloads: é esperado. */
      runError = error;
    }

    const file = findOutput(dir, ['mp3', 'm4a', 'opus', 'ogg', 'webm']);

    if (file) return file;

    clearDir(dir);
  }

  throw new Error(
    'SoundCloud: ' +
    (runError && !/max-downloads|código 101/i.test(runError.message)
      ? runError.message
      : 'nenhuma faixa completa encontrada')
  );
}

/* ---------------------------------------------------------- */
/* download — 3) API pública de reserva                        */
/* ---------------------------------------------------------- */

async function downloadToFile(url, destination, headers = {}, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);
  const cancelamento = sinalDaCorrida();
  const aoCancelar = () => controller.abort();

  if (cancelamento?.aborted) controller.abort();
  else cancelamento?.addEventListener('abort', aoCancelar, { once: true });

  try {
    const response = await fetch(url, {
      redirect: 'follow',
      method: options.method || 'GET',
      body: options.body,
      headers: { 'User-Agent': UA, ...headers },
      signal: controller.signal
    });

    if (!response.ok || !response.body) {
      throw new Error(`HTTP ${response.status}`);
    }

    const type = String(response.headers.get('content-type') || '');

    if (options.expectType && !options.expectType.test(type)) {
      throw new Error(`resposta inesperada (${type || 'sem tipo'})`);
    }

    const declared = Number(response.headers.get('content-length') || 0);

    if (declared > MAX_FILE_BYTES) {
      throw new Error('arquivo grande demais');
    }

    const out = fs.createWriteStream(destination);
    let total = 0;

    try {
      for await (const chunk of response.body) {
        total += chunk.length;

        if (total > MAX_FILE_BYTES) {
          throw new Error('arquivo grande demais');
        }

        if (!out.write(chunk)) {
          await new Promise(resolve => out.once('drain', resolve));
        }
      }
    } finally {
      await new Promise(resolve => out.end(resolve));
    }

    if (total < 10 * 1024) throw new Error('download vazio');

    return destination;
  } finally {
    clearTimeout(timer);
    cancelamento?.removeEventListener('abort', aoCancelar);
  }
}

async function downloadWithFallbackApi(video, kind, dir) {
  const response = await fetch('https://www.clipto.com/api/youtube', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': UA
    },
    body: JSON.stringify({
      url: `https://www.youtube.com/watch?v=${video.id}`
    }),
    signal: sinalComLimite(30000)
  });

  if (!response.ok) throw new Error(`API reserva HTTP ${response.status}`);

  const data = await response.json();
  const medias = Array.isArray(data?.medias) ? data.medias : [];

  const byItag = itag =>
    medias.find(media => Number(media.itag) === itag && media.url);

  const chosen =
    kind === 'audio'
      ? byItag(140) || byItag(139) || byItag(18)
      : byItag(18) ||
        medias.find(m => m.url && m.ext === 'mp4' && m.is_audio);

  if (!chosen) throw new Error('API reserva sem formato compatível');

  const ext =
    kind === 'audio'
      ? (Number(chosen.itag) === 18 ? 'mp4' : 'm4a')
      : 'mp4';

  return await downloadToFile(
    chosen.url,
    path.join(dir, `${video.id}.${ext}`)
  );
}

/* ---------------------------------------------------------- */
/* download — 4) ytdl-core                                     */
/* ---------------------------------------------------------- */

async function downloadWithYtdlCore(video, kind, dir) {
  const mod = await import('@distube/ytdl-core');
  const ytdl = [mod.default?.default, mod.default, mod].find(item => typeof item === 'function');

  if (!ytdl) throw new Error('ytdl-core indisponível');

  const destination = path.join(dir, `${video.id}.mp4`);

  await new Promise((resolve, reject) => {
    const stream = ytdl(
      `https://www.youtube.com/watch?v=${video.id}`,
      {
        quality: kind === 'audio' ? 'highestaudio' : 18,
        filter: kind === 'audio' ? 'audioonly' : 'audioandvideo'
      }
    );

    const out = fs.createWriteStream(destination);

    const timer = setTimeout(() => {
      stream.destroy(new Error('tempo esgotado'));
    }, ATTEMPT_TIMEOUT_MS);

    sinalDaCorrida()?.addEventListener(
      'abort',
      () => stream.destroy(new Error('cancelado')),
      { once: true }
    );

    stream.on('error', error => {
      clearTimeout(timer);
      out.destroy();
      reject(error);
    });

    out.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });

    out.on('finish', () => {
      clearTimeout(timer);
      resolve();
    });

    stream.pipe(out);
  });

  if (fs.statSync(destination).size < 10 * 1024) {
    throw new Error('download vazio');
  }

  return destination;
}

/* ---------------------------------------------------------- */
/* conversão                                                   */
/* ---------------------------------------------------------- */

async function toMp3(file, bins) {
  const lower = file.toLowerCase();

  if (lower.endsWith('.mp3')) return file;
  if (!bins.ffmpeg) return file;

  const base = file.replace(/\.[^.]+$/, '');

  /*
   * Áudio AAC (m4a/mp4): só reempacota, sem converter. Leva menos de
   * um segundo e o WhatsApp toca normalmente.
   */
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) {
    const m4a = base + '.kyara.m4a';

    try {
      await run(
        bins.ffmpeg,
        [
          '-y', '-loglevel', 'error',
          '-i', file,
          '-vn',
          '-c:a', 'copy',
          '-movflags', '+faststart',
          m4a
        ],
        60000
      );

      if (fs.existsSync(m4a) && fs.statSync(m4a).size > 10 * 1024) {
        return m4a;
      }
    } catch (error) {
      if (error?.message === 'cancelado') throw error;
    }
  }

  const output = base + '.mp3';

  try {
    await run(
      bins.ffmpeg,
      [
        '-y', '-loglevel', 'error',
        '-i', file,
        '-vn',
        '-c:a', 'libmp3lame',
        '-b:a', '128k',
        '-ar', '44100',
        output
      ],
      120000
    );

    if (fs.existsSync(output) && fs.statSync(output).size > 10 * 1024) {
      return output;
    }
  } catch (error) {
    if (error?.message === 'cancelado') throw error;
  }

  return file;
}

/**
 * Monta a ordem de largada: cada caminho entra na corrida alguns segundos
 * depois do anterior. O SoundCloud (que pode trazer outra gravação da
 * mesma música) só vale quando os caminhos do YouTube demoram demais.
 */
export function planejarCorrida(nomes, intervalo = INTERVALO_LARGADA_MS) {
  return nomes.map((name, index) => ({
    name,
    /* Os dois primeiros largam juntos; os outros entram um de cada vez. */
    inicio: Math.max(0, index - 1) * intervalo,
    /* Se o SoundCloud larga na frente, o YouTube já vinha falhando: não espera. */
    reserva: name === 'soundcloud' && index > 0
  }));
}

/**
 * Baixa a mídia com os caminhos disputando uma corrida.
 *
 * @returns {Promise<{ file: string, dir: string, method: string }>}
 */
export async function baixarMidiaYouTube(video, kind) {
  cleanOldTemp();

  const bins = await ensureBinaries();
  const dir = makeTempDir();
  const pasta = name => {
    const sub = path.join(dir, name);

    fs.mkdirSync(sub, { recursive: true });

    return sub;
  };

  const allMethods = [
    ['yt-dlp', () => downloadWithYtDlp(video, kind, pasta('yt-dlp'), bins)]
  ];

  if (kind === 'audio') {
    allMethods.push(
      ['soundcloud', () => downloadFromSoundCloud(video, pasta('soundcloud'), bins)],
      ['conversor', () => downloadWithConverter(video, pasta('conversor'))]
    );
  }

  allMethods.push(
    ['piped', () => downloadWithPiped(video, kind, pasta('piped'))],
    ['espelho', () => downloadWithMirror(video, kind, pasta('espelho'), bins)],
    ['reserva', () => downloadWithFallbackApi(video, kind, pasta('reserva'))],
    ['ytdl-core', () => downloadWithYtdlCore(video, kind, pasta('ytdl-core'))]
  );

  const lembrado = lastGoodMethod[kind];
  const methods = ordenarMetodos(
    allMethods.filter(([name]) => !SKIPPED_METHODS.has(name)),
    lembrado && Date.now() < lembrado.until ? lembrado.name : null
  );

  const funcoes = new Map(methods);
  const plano = planejarCorrida(methods.map(([name]) => name));
  const errors = [];
  const cancelar = new AbortController();
  const inicio = Date.now();

  const vencedor = await new Promise(resolve => {
    let decidido = false;
    let rodando = 0;
    let proximo = 0;
    let reserva = null;
    const timers = [];

    const decidir = resultado => {
      if (decidido) return;

      decidido = true;
      timers.forEach(clearTimeout);
      resolve(resultado);
    };

    const conferirFim = () => {
      if (decidido || rodando > 0 || proximo < plano.length) return;

      decidir(reserva);
    };

    const largar = () => {
      if (decidido || proximo >= plano.length) return;

      const item = plano[proximo];
      proximo += 1;
      rodando += 1;

      corrida.run({ signal: cancelar.signal }, async () => {
        let file = await funcoes.get(item.name)();

        if (kind === 'audio') file = await toMp3(file, bins);

        return file;
      }).then(
        file => {
          rodando -= 1;

          const resultado = { file, dir, method: item.name };
          const semYouTube = rodando === 0 && proximo >= plano.length;

          /* A reserva espera um pouco pelos caminhos do próprio YouTube. */
          if (item.reserva && !semYouTube && Date.now() - inicio < ESPERA_MAXIMA_YOUTUBE_MS) {
            reserva = resultado;

            timers.push(setTimeout(
              () => decidir(resultado),
              ESPERA_MAXIMA_YOUTUBE_MS - (Date.now() - inicio)
            ));

            return;
          }

          decidir(resultado);
        },
        error => {
          rodando -= 1;

          if (decidido) return;

          errors.push(`${item.name}: ${error?.message || error}`);

          console.log(
            `[KYARA PLAY] ⚠️ ${item.name} falhou:`,
            String(error?.message || error).slice(0, 200)
          );

          /* Um caminho falhou: o próximo larga na hora, sem esperar a vez. */
          largar();
          conferirFim();
        }
      );
    };

    for (const item of plano) {
      timers.push(setTimeout(() => {
        if (plano.indexOf(item) >= proximo) largar();
      }, item.inicio));
    }

    if (kind === 'audio') {
      timers.push(setTimeout(() => {
        if (!reserva) errors.push(`tempo esgotado (${PRAZO_AUDIO_MS / 1000}s)`);
        decidir(reserva);
      }, PRAZO_AUDIO_MS));
    }
  });

  cancelar.abort();

  if (vencedor) {
    lembrarMetodo(kind, vencedor.method);

    return vencedor;
  }

  removeDir(dir);

  const error = new Error(errors.join(' | '));
  error.blocked = errors.some(e => BLOCKED_PATTERN.test(e));

  throw error;
}

/* ---------------------------------------------------------- */
/* mensagens                                                   */
/* ---------------------------------------------------------- */

function buildCard(video, kind) {
  const isAudio = kind === 'audio';

  return [
    `╭━━〔 ${isAudio ? '🎵 *KYARA PLAY*' : '🎬 *KYARA VÍDEO*'} 〕━━╮`,
    `┃`,
    `┃ 📌 *${video.title}*`,
    `┃`,
    `┃ 👤 Canal: ${video.author}`,
    `┃ ⏱️ Duração: ${formatDuration(video.seconds)}`,
    video.views ? `┃ 👁️ Views: ${formatViews(video.views)}` : null,
    video.ago ? `┃ 📅 Postado: ${video.ago}` : null,
    `┃ 🔗 youtu.be/${video.id}`,
    `┃`,
    ...blocoDetalhes({ borda: '┃' }),
    `┃`,
    `┃ ⏳ ${isAudio ? 'Enviando o áudio' : 'Enviando o vídeo'}, aguarde...`,
    `╰━━━━━━━━━━━━━━━━━━━━╯`
  ]
    .filter(line => line !== null)
    .join('\n');
}

async function react(sock, from, info, emoji) {
  try {
    await sock.sendMessage(from, {
      react: { text: emoji, key: info.key }
    });
  } catch {}
}

/**
 * Trata /play e /video. Retorna true quando o comando era dele.
 */
export async function handleKyaraPlay({
  sock,
  from,
  info,
  command,
  q,
  prefix = '/',
  reply
}) {
  const cmd = String(command || '').toLowerCase();

  if (!ehComandoKyaraPlay(cmd)) return false;

  const kind = VIDEO_COMMANDS.has(cmd) ? 'video' : 'audio';
  const query = String(q || '').trim();

  const say = async text => {
    try {
      if (typeof reply === 'function') return await reply(text);

      return await sock.sendMessage(from, { text }, { quoted: info });
    } catch (error) {
      console.error('[KYARA PLAY] erro ao responder:', error?.message || error);
    }
  };

  if (!query) {
    await say(
      kind === 'audio'
        ? `╭━━〔 🎵 *KYARA PLAY* 〕━━╮\n` +
          `┃\n` +
          `┃ Digite o nome da música ou um link.\n` +
          `┃\n` +
          `┃ 💡 Exemplo:\n` +
          `┃ ${prefix}play Matuê 333\n` +
          `╰━━━━━━━━━━━━━━━━━━━━╯`
        : `╭━━〔 🎬 *KYARA VÍDEO* 〕━━╮\n` +
          `┃\n` +
          `┃ Digite o nome do vídeo ou um link.\n` +
          `┃\n` +
          `┃ 💡 Exemplo:\n` +
          `┃ ${prefix}video gol do Brasil\n` +
          `╰━━━━━━━━━━━━━━━━━━━━╯`
    );

    return true;
  }

  const requester =
    info?.key?.participant ||
    info?.key?.remoteJid ||
    from;

  const lockKey = `${from}:${requester}`;

  if (inFlight.has(lockKey)) {
    await say('⏳ Calma! Ainda estou baixando o seu pedido anterior.');
    return true;
  }

  inFlight.add(lockKey);

  let tempDir = null;

  try {
    await react(sock, from, info, '🔎');

    let video = null;

    try {
      video = await resolveVideo(query);
    } catch (error) {
      console.error('[KYARA PLAY] pesquisa falhou:', error?.message || error);
    }

    if (!video) {
      await react(sock, from, info, '❌');
      await say(`❌ Não encontrei nada para: *${query}*`);
      return true;
    }

    const limit = kind === 'audio' ? MAX_AUDIO_SECONDS : MAX_VIDEO_SECONDS;

    if (video.seconds && video.seconds > limit) {
      await react(sock, from, info, '❌');
      await say(
        `❌ *${video.title}* tem ${formatDuration(video.seconds)}.\n\n` +
        `O limite para ${kind === 'audio' ? 'áudio' : 'vídeo'} é ` +
        `${formatDuration(limit)}.`
      );
      return true;
    }

    video.busca = query;

    const card = buildCard(video, kind);

    /* O download começa na hora, enquanto o cartão é enviado em paralelo. */
    const downloadPromise = baixarMidiaYouTube(video, kind);
    downloadPromise.catch(() => {});

    const cardPromise = sock
      .sendMessage(
        from,
        { image: { url: video.thumbnail }, caption: card },
        { quoted: info }
      )
      .catch(() => say(card));

    const result = await downloadPromise;
    await cardPromise;

    tempDir = result.dir;

    const size = fs.statSync(result.file).size;

    if (size > MAX_FILE_BYTES) {
      await react(sock, from, info, '❌');
      await say(
        `❌ O arquivo ficou com ${formatSize(size)} e passa do limite do WhatsApp.`
      );
      return true;
    }

    if (kind === 'audio') {
      const isMp3 = result.file.toLowerCase().endsWith('.mp3');

      await sock.sendMessage(
        from,
        {
          audio: { url: result.file },
          mimetype: isMp3 ? 'audio/mpeg' : 'audio/mp4',
          fileName: safeFileName(video.title, isMp3 ? 'mp3' : 'm4a'),
          ptt: false
        },
        { quoted: info }
      );
    } else {
      const caption = `🎬 *${video.title}*\n⏱️ ${formatDuration(video.seconds)} • 💾 ${formatSize(size)}`;

      if (size > MAX_VIDEO_INLINE_BYTES) {
        await sock.sendMessage(
          from,
          {
            document: { url: result.file },
            mimetype: 'video/mp4',
            fileName: safeFileName(video.title, 'mp4'),
            caption
          },
          { quoted: info }
        );
      } else {
        await sock.sendMessage(
          from,
          {
            video: { url: result.file },
            mimetype: 'video/mp4',
            fileName: safeFileName(video.title, 'mp4'),
            caption
          },
          { quoted: info }
        );
      }
    }

    console.log(
      `[KYARA PLAY] ✅ ${kind} enviado (${result.method}): ${video.title}`
    );
  } catch (error) {
    console.error('[KYARA PLAY] ❌', error?.message || error);

    await react(sock, from, info, '❌');

    await say(
      error?.blocked
        ? '❌ *Não consegui baixar esse agora.*\n\n' +
          'O YouTube está limitando os downloads e os caminhos ' +
          'alternativos também falharam. Tente de novo em alguns ' +
          'minutos ou peça outro nome/link.'
        : '❌ *Não consegui baixar agora.*\n\n' +
          'Tente de novo em alguns instantes ou use outro nome/link.'
    );
  } finally {
    inFlight.delete(lockKey);

    if (tempDir) {
      /* Dá tempo do upload terminar antes de apagar. */
      setTimeout(() => removeDir(tempDir), 60000).unref?.();
    }
  }

  return true;
}
