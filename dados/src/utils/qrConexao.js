/*
 * 🌸 KYARA • QR CODE DE CONEXÃO
 *
 * O QR do WhatsApp é grande (cerca de 60 colunas no terminal).
 * Quando o console é mais estreito que isso (Termux em pé, painel
 * de hospedagem no celular), as linhas quebram e o QR sai deformado.
 *
 * Aqui o QR:
 *   1. só é desenhado no console quando cabe na largura disponível;
 *   2. é sempre salvo como imagem (kyara-qr.png na raiz do bot),
 *      que pode ser aberta e escaneada sem depender do console.
 */
import fs from 'fs/promises';
import path, { dirname } from 'path';
import { fileURLToPath } from 'url';
import qrcodeTerminal from 'qrcode-terminal';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const QR_IMAGE_PATH = path.join(__dirname, '..', '..', '..', 'kyara-qr.png');

/* Texto do QR em meio-blocos, sem linhas vazias sobrando. */
export const gerarQrTexto = (qr) => {
    let texto = '';
    qrcodeTerminal.generate(qr, { small: true }, (saida) => {
        texto = String(saida || '');
    });
    return texto
        .split('\n')
        .map((linha) => linha.replace(/\r/g, ''))
        .filter((linha) => linha.length > 0);
};

export const larguraDoQr = (linhas) =>
    linhas.reduce((maior, linha) => Math.max(maior, [...linha].length), 0);

/* true quando o console é conhecido e estreito demais para o QR. */
export const qrNaoCabe = (largura, colunas) =>
    Number.isFinite(colunas) && colunas > 0 && largura > colunas;

export const salvarQrImagem = async (qr, destino = QR_IMAGE_PATH) => {
    try {
        const { default: QRCode } = await import('qrcode');
        await QRCode.toFile(destino, qr, {
            type: 'png',
            width: 600,
            margin: 3,
            errorCorrectionLevel: 'L'
        });
        return destino;
    } catch {
        return null;
    }
};

export const removerQrImagem = async (destino = QR_IMAGE_PATH) => {
    try {
        await fs.unlink(destino);
    } catch {}
};

export const mostrarQrConexao = async (qr, {
    colunas = process.stdout?.columns,
    log = console.log
} = {}) => {
    const linhas = gerarQrTexto(qr);
    const largura = larguraDoQr(linhas);
    const imagem = await salvarQrImagem(qr);

    log('');
    log('🔗 🌸 KYARA • QR CODE (um novo aparece quando este expirar):');

    if (qrNaoCabe(largura, colunas)) {
        log(`⚠️ Seu console tem ${colunas} colunas e o QR precisa de ${largura}.`);
        log('   Desenhar aqui deixaria o QR deformado, então ele não foi impresso.');
        log('   👉 Diminua a letra do terminal (pinça com dois dedos no Termux)');
        log('      ou deite o celular: o próximo QR aparece sozinho em instantes.');
    } else {
        /* Uma única escrita: evita outras mensagens no meio do QR. */
        log(linhas.join('\n'));
        log('📱 Escaneie o QR code acima com o WhatsApp para autenticar o bot.');
    }

    if (imagem) {
        log(`🖼️ O QR também foi salvo como imagem: ${imagem}`);
        log('   Abra esse arquivo e escaneie por ele se o console atrapalhar.');
    }
    log('💡 Sem outro aparelho para escanear? Use a conexão por código (número) em vez do QR.');

    return { largura, colunas, impresso: !qrNaoCabe(largura, colunas), imagem };
};
