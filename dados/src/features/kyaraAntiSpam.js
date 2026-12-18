// 🚫 KYARA ANTI-SPAM (regras puras)
// Detecta, sem precisar ativar nada:
//  - qualquer link (normal, escondido com caracteres invisíveis, em enquete,
//    em convite de grupo ou em anúncio embutido na mensagem)
//  - mensagens de venda/golpe ("estou vendendo...", "notas falsas"...)
// Quem aplica a punição é o kyaraInteracao.js.

import { normalizarTexto } from './kyaraGuardiao.js';

// Campos da mensagem que carregam texto escrito por quem enviou.
const CAMPOS_DE_TEXTO = new Set([
  'conversation', 'text', 'caption', 'name', 'optionName', 'title', 'description', 'body', 'footer',
  'contentText', 'footerText', 'hydratedContentText', 'hydratedFooterText', 'hydratedTitleText',
  'selectedDisplayText', 'displayText', 'matchedText', 'canonicalUrl', 'sourceUrl', 'mediaUrl',
  'displayName', 'groupName', 'inviteCode', 'buttonText', 'url_link', 'merchant_url', 'location'
]);
// Partes que não foram escritas por quem enviou (mensagem respondida, miniaturas...).
const IGNORAR = new Set(['quotedMessage', 'jpegThumbnail', 'thumbnail', 'messageContextInfo', 'mediaKey', 'fileSha256', 'fileEncSha256']);

const INVISIVEIS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/g;

/** Junta todo o texto escrito na mensagem (legenda, enquete, botões, anúncio...). */
export function textoDaMensagemInteira(message) {
  const partes = [];
  const andar = (valor, chave, nivel) => {
    if (valor == null || nivel > 12) return;
    if (typeof valor === 'string') {
      if (CAMPOS_DE_TEXTO.has(chave)) partes.push(valor);
      return;
    }
    if (Array.isArray(valor)) { valor.forEach((item) => andar(item, chave, nivel + 1)); return; }
    if (typeof valor !== 'object' || Buffer.isBuffer(valor) || valor instanceof Uint8Array) return;
    for (const [k, v] of Object.entries(valor)) {
      if (IGNORAR.has(k)) continue;
      andar(v, k, nivel + 1);
    }
  };
  andar(message, '', 0);
  return partes.join('\n').replace(INVISIVEIS, '');
}

const TLDS = 'com|net|org|br|me|ly|io|gg|app|link|xyz|site|online|shop|store|info|tv|vip|top|club|live|bet|dev|co|cc|to|biz|page|win|fun|pro';
const REGEX_LINKS = new RegExp(
  '(?:https?:\\/\\/|www\\.)[^\\s<>"\']+' +
  `|(?<![@\\w.])(?:[a-z0-9-]{2,}\\.)+(?:${TLDS})(?![a-z0-9])(?:\\/[^\\s<>"']*)?`,
  'gi'
);
// Link de grupo escrito com espaços ou pontos no meio para enganar o filtro.
const REGEX_GRUPO = /chat\s*\.?\s*whatsapp\s*\.?\s*com\s*\/\s*(?:invite\/)?[a-z0-9]{10,}|wa\s*\.\s*me\s*\/\s*\S+/i;

// Sites que os comandos do próprio bot usam (/play, /video, /tiktok...).
const SITES_DE_MIDIA = /(^|\.)(youtube\.com|youtu\.be|tiktok\.com|instagram\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|spotify\.com|soundcloud\.com|pinterest\.com|pin\.it|kwai\.com|threads\.net)$/i;

function dominioDe(link) {
  return String(link).replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[/?#:]/)[0].toLowerCase();
}

/** Lista os links escritos na mensagem. */
export function linksDaMensagem(message) {
  const texto = textoDaMensagemInteira(message);
  const links = texto.match(REGEX_LINKS) || [];
  const grupo = texto.match(REGEX_GRUPO);
  if (grupo) links.push(grupo[0].replace(/\s+/g, ''));
  if (message?.groupInviteMessage) links.push('chat.whatsapp.com/convite');
  return [...new Set(links)];
}

/**
 * A mensagem tem link proibido?
 * Em comandos do bot, links de música/vídeo (YouTube, TikTok...) são liberados.
 */
export function temLinkProibido(message, { ehComando = false } = {}) {
  const links = linksDaMensagem(message);
  if (!links.length) return false;
  if (!ehComando) return true;
  return links.some((link) => !SITES_DE_MIDIA.test(dominioDe(link)));
}

const FRASES_GOLPE = [
  'notas falsas', 'nota falsa', 'notas fake', 'nota fake', 'cedulas falsas', 'cedula falsa', 'dinheiro falso',
  'cartao clonado', 'cartoes clonados', 'cc full', 'cc fullz', 'aprovacao de cartao', 'limite liberado',
  'pix falso', 'comprovante falso', 'tela fake', 'esquema do pix', 'esquema de pix', 'chip clonado',
  'renda extra garantida', 'lucro garantido', 'ganhe dinheiro facil', 'dinheiro facil'
];
const FRASES_VENDA = [
  'vendendo', 'vende se', 'vendese', 'a venda', 'vendas no pv', 'faco entrega', 'aceito pix', 'so chamar no pv',
  'chama no pv para comprar', 'chama no privado para comprar', 'interessados chamar', 'compre ja', 'compre agora',
  'promocao imperdivel', 'tabela de precos', 'faca seu pedido'
];
// "vendo" também é o verbo ver ("estou vendo o jogo"): só conta sem "estou/tô" antes.
const REGEX_VENDO = /(?<!\b(?:estou|estava|estamos|to|tou|tava|ta|esta|fico|ficar|so|ja|ainda|toh|tamo|nao) )\bvendo (?!que\b|se\b|isso\b|nada\b|tudo\b|aqui\b|voce\b|vc\b|agora\b|ele\b|ela\b|eles\b|elas\b|o jogo\b|a live\b|o video\b|o filme\b)[a-z]/;

/** O texto é anúncio de venda ou golpe? */
export function ehVendaOuGolpe(texto) {
  // normalizarTexto troca dígitos por letras; aqui só importam as palavras.
  const t = ` ${normalizarTexto(texto)} `;
  if (t.trim().length < 5) return false;
  if (FRASES_GOLPE.some((f) => t.includes(` ${f} `) || t.includes(` ${f}s `))) return true;
  if (FRASES_VENDA.some((f) => t.includes(` ${f} `))) return true;
  return REGEX_VENDO.test(t);
}

/** Motivo para remover a mensagem ('link' | 'venda') ou null. */
export function motivoDeSpam(message, { ehComando = false } = {}) {
  if (!message) return null;
  if (temLinkProibido(message, { ehComando })) return 'link';
  if (!ehComando && ehVendaOuGolpe(textoDaMensagemInteira(message))) return 'venda';
  return null;
}
