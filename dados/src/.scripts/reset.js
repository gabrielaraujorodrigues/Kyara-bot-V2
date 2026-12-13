#!/usr/bin/env node

/*
 * 🌸 KYARA • RESET DA CONEXÃO
 *
 * Apaga a sessão do WhatsApp e o número salvo, para conectar
 * do zero (outro número, ou trocar entre QR e código).
 *
 * Uso: npm run reset
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATABASE = path.resolve(__dirname, '..', '..', 'database');

const targets = [
    path.join(DATABASE, 'qr-code'),
    path.join(DATABASE, 'conexao.json')
];

for (const target of targets) {
    try {
        fs.rmSync(target, { recursive: true, force: true });
        console.log('🗑️  Removido:', path.relative(process.cwd(), target));
    } catch (error) {
        console.error('⚠️  Não consegui remover', target, '-', error.message);
    }
}

console.log('');
console.log('✅ Pronto. Inicie o bot (npm start) para conectar de novo.');
