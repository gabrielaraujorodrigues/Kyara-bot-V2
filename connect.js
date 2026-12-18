// Atalho para hospedagens (ex.: hospedagem de Discord) que iniciam pelo arquivo connect.js na raiz.
// Se as dependências (node_modules) não estiverem instaladas, instala sozinho antes de ligar o bot.
import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = dirname(fileURLToPath(import.meta.url));
const precisaInstalar = ['baileys', 'pino', 'node-cron', 'axios', '@tensorflow-models/coco-ssd'].some(
  (pkg) => !existsSync(join(raiz, 'node_modules', pkg, 'package.json'))
);

if (precisaInstalar) {
  console.log('[KYARA] node_modules ausente ou incompleto — instalando dependências (pode demorar alguns minutos)...');
  try {
    execSync('npm install --omit=dev --no-audit --no-fund', { cwd: raiz, stdio: 'inherit' });
  } catch {
    console.log('[KYARA] npm install falhou, tentando de novo com --legacy-peer-deps...');
    execSync('npm install --omit=dev --no-audit --no-fund --legacy-peer-deps', { cwd: raiz, stdio: 'inherit' });
  }
  console.log('[KYARA] Dependências instaladas. Ligando o bot...');
}

await import('./dados/src/connect.js');
