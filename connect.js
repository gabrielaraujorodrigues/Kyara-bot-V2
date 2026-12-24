// Atalho para hospedagens (ex.: hospedagem de Discord) que iniciam pelo arquivo connect.js na raiz.
// Se as dependências (node_modules) não estiverem instaladas, instala sozinho antes de ligar o bot.
import { existsSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Versões do Node.js aceitas: 20, 21, 22, 23 e mais novas.
const nodeMaior = Number(process.versions.node.split('.')[0]);
if (nodeMaior < 20) {
  console.error(`[KYARA] Node.js ${process.version} é antigo demais. Use a versão 20, 21, 22 ou 23.`);
  process.exit(1);
}

const raiz = dirname(fileURLToPath(import.meta.url));
const faltaPacote = ['baileys', 'pino', 'node-cron', 'axios', '@tensorflow-models/coco-ssd'].some(
  (pkg) => !existsSync(join(raiz, 'node_modules', pkg, 'package.json'))
);

// Depois de uma atualização enviada por cima da pasta antiga, o node_modules pode ter ficado
// com a biblioteca do WhatsApp velha. Compara a versão instalada com a pedida no package.json.
function numeros(versao) {
  return String(versao).replace(/^[^0-9]*/, '').split('-')[0].split('.').map((n) => Number(n) || 0);
}
function bibliotecaDesatualizada() {
  try {
    const pedida = JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8')).dependencies?.baileys;
    const instalada = JSON.parse(readFileSync(join(raiz, 'node_modules', 'baileys', 'package.json'), 'utf8')).version;
    if (!pedida || !instalada) return false;
    const a = numeros(instalada);
    const b = numeros(pedida);
    for (let i = 0; i < 3; i++) {
      if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0);
    }
    // Mesma numeração: uma versão de teste (ex.: 7.3.0-rc1) é mais antiga que a final.
    return String(instalada).includes('-') && !String(pedida).includes('-');
  } catch {
    return false;
  }
}

const precisaInstalar = faltaPacote || bibliotecaDesatualizada();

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
