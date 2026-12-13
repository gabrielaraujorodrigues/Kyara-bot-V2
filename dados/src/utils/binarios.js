/*
 * ============================================================
 * KYARA • BINÁRIOS (yt-dlp + ffmpeg)
 *
 * Hospedagens de painel normalmente NÃO têm yt-dlp nem ffmpeg
 * instalados. Este módulo garante os dois sozinho:
 *
 *  - yt-dlp  → baixado automaticamente para dados/bin/
 *  - ffmpeg  → usa o do sistema ou o pacote "ffmpeg-static"
 *
 * A pasta dados/bin entra no PATH do processo, então qualquer
 * spawn('yt-dlp') / spawn('ffmpeg') do bot passa a funcionar.
 * ============================================================
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const BIN_DIR = path.resolve(__dirname, '..', '..', 'bin');

const IS_WIN = process.platform === 'win32';
const YTDLP_NAME = IS_WIN ? 'yt-dlp.exe' : 'yt-dlp';
const FFMPEG_NAME = IS_WIN ? 'ffmpeg.exe' : 'ffmpeg';

const YTDLP_LOCAL = path.join(BIN_DIR, YTDLP_NAME);
const FFMPEG_LOCAL = path.join(BIN_DIR, FFMPEG_NAME);

const RELEASE_BASE =
  'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';

/* Atualiza o yt-dlp local a cada 3 dias (o YouTube muda sempre). */
const YTDLP_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

let pathReady = false;
let ensurePromise = null;

function addBinDirToPath() {
  if (pathReady) return;

  try {
    fs.mkdirSync(BIN_DIR, { recursive: true });
  } catch {}

  const current = String(process.env.PATH || '');
  const parts = current.split(path.delimiter);

  if (!parts.includes(BIN_DIR)) {
    process.env.PATH = BIN_DIR + path.delimiter + current;
  }

  pathReady = true;
}

function runs(command, args = ['--version'], timeout = 20000) {
  try {
    const result = spawnSync(command, args, {
      stdio: 'ignore',
      timeout
    });

    return !result.error && result.status === 0;
  } catch {
    return false;
  }
}

function isMusl() {
  try {
    if (fs.existsSync('/etc/alpine-release')) return true;

    const report = process.report?.getReport?.();

    return Boolean(report && !report.header?.glibcVersionRuntime);
  } catch {
    return false;
  }
}

function ytDlpCandidates() {
  if (IS_WIN) return ['yt-dlp.exe'];

  if (process.platform === 'darwin') return ['yt-dlp_macos'];

  const arch = os.arch();
  const list = [];

  if (isMusl()) {
    list.push(
      arch === 'arm64'
        ? 'yt-dlp_musllinux_aarch64'
        : 'yt-dlp_musllinux'
    );
  }

  if (arch === 'arm64') list.push('yt-dlp_linux_aarch64');
  else if (arch === 'arm') list.push('yt-dlp_linux_armv7l');
  else list.push('yt-dlp_linux');

  /* Versão universal: precisa de python3 instalado. */
  list.push('yt-dlp');

  return list;
}

async function download(url, destination) {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'kyara-bot' }
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());

  if (buffer.length < 500000) {
    throw new Error('arquivo incompleto');
  }

  const temp = destination + '.tmp';

  fs.writeFileSync(temp, buffer);
  fs.chmodSync(temp, 0o755);
  fs.renameSync(temp, destination);
}

async function installYtDlp() {
  let lastError = null;

  for (const name of ytDlpCandidates()) {
    try {
      await download(RELEASE_BASE + name, YTDLP_LOCAL);

      if (runs(YTDLP_LOCAL)) {
        console.log(`✅ [KYARA BIN] yt-dlp instalado (${name}).`);
        return true;
      }

      lastError = new Error(`${name} não executa nesta máquina`);
    } catch (error) {
      lastError = error;
    }
  }

  try {
    fs.rmSync(YTDLP_LOCAL, { force: true });
  } catch {}

  console.error(
    '⚠️ [KYARA BIN] Não foi possível instalar o yt-dlp:',
    lastError?.message || lastError
  );

  return false;
}

async function ensureYtDlp() {
  if (fs.existsSync(YTDLP_LOCAL)) {
    let age = 0;

    try {
      age = Date.now() - fs.statSync(YTDLP_LOCAL).mtimeMs;
    } catch {}

    if (runs(YTDLP_LOCAL)) {
      if (age > YTDLP_MAX_AGE_MS) {
        /* Atualiza em segundo plano, sem travar o comando. */
        installYtDlp().catch(() => {});
      }

      return YTDLP_LOCAL;
    }
  }

  if (await installYtDlp()) return YTDLP_LOCAL;

  /* Último recurso: yt-dlp já instalado no sistema. */
  if (runs('yt-dlp')) return 'yt-dlp';

  return null;
}

async function ensureFfmpeg() {
  if (fs.existsSync(FFMPEG_LOCAL) && runs(FFMPEG_LOCAL, ['-version'])) {
    return FFMPEG_LOCAL;
  }

  if (runs('ffmpeg', ['-version'])) return 'ffmpeg';

  try {
    const mod = await import('ffmpeg-static');
    const staticPath = mod?.default || mod;

    /*
     * Algumas hospedagens bloqueiam os scripts de instalação do npm,
     * então o binário não é baixado. Baixamos aqui.
     */
    if (typeof staticPath === 'string' && !fs.existsSync(staticPath)) {
      const installer = path.join(path.dirname(staticPath), 'install.js');

      if (fs.existsSync(installer)) {
        spawnSync(process.execPath, [installer], {
          cwd: path.dirname(staticPath),
          stdio: 'ignore',
          timeout: 180000
        });
      }
    }

    if (
      typeof staticPath === 'string' &&
      fs.existsSync(staticPath)
    ) {
      try {
        fs.chmodSync(staticPath, 0o755);
      } catch {}

      try {
        fs.rmSync(FFMPEG_LOCAL, { force: true });
        fs.symlinkSync(staticPath, FFMPEG_LOCAL);
      } catch {
        try {
          fs.copyFileSync(staticPath, FFMPEG_LOCAL);
          fs.chmodSync(FFMPEG_LOCAL, 0o755);
        } catch {}
      }

      if (runs(FFMPEG_LOCAL, ['-version'])) {
        console.log('✅ [KYARA BIN] ffmpeg pronto (ffmpeg-static).');
        return FFMPEG_LOCAL;
      }

      if (runs(staticPath, ['-version'])) return staticPath;
    }
  } catch {}

  console.error(
    '⚠️ [KYARA BIN] ffmpeg não encontrado. ' +
    'Rode "npm install" para instalar o ffmpeg-static.'
  );

  return null;
}

/**
 * Garante yt-dlp e ffmpeg. Pode ser chamado quantas vezes quiser:
 * o trabalho pesado só acontece uma vez.
 *
 * @returns {Promise<{ ytdlp: string|null, ffmpeg: string|null }>}
 */
export function ensureBinaries() {
  addBinDirToPath();

  if (!ensurePromise) {
    ensurePromise = (async () => {
      const [ytdlp, ffmpeg] = await Promise.all([
        ensureYtDlp().catch(() => null),
        ensureFfmpeg().catch(() => null)
      ]);

      return { ytdlp, ffmpeg };
    })();

    ensurePromise.then(result => {
      /* Se algo faltou, permite tentar de novo depois. */
      if (!result.ytdlp || !result.ffmpeg) {
        setTimeout(() => {
          ensurePromise = null;
        }, 60000).unref?.();
      }
    });
  }

  return ensurePromise;
}

addBinDirToPath();
