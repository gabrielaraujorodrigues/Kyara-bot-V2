// 🎙️ KYARA — FILTRO DE TEXTO ANTES DA VOZ
//
// Todo texto passa por aqui antes de virar áudio. O filtro:
// 1) troca risada escrita ("kkkk", "haha", "rsrs", "huehue"...) por uma pausa
//    (no meio da frase) ou por uma interjeição curta (no começo, no fim ou
//    sozinha), para a voz não soletrar letras repetidas;
// 2) tira emojis, carinhas, enfeites, links, marcações e símbolos;
// 3) abre abreviações de internet ("vc", "tb", "pq") e encurta letras
//    esticadas ("oiiiii", "nãooooo");
// 4) arruma a pontuação para a fala ter pausas naturais.
//
// Arquivo sem dependências: pode ser testado sozinho.

/** O que a voz fala no lugar da risada, conforme o tamanho dela. Edite à vontade. */
export const RISADAS_FALADAS = {
  suave: 'hehe',        // rs, rsrs, kk, hehe, hihi
  media: 'haha',        // kkk, kkkk, haha, kaka
  longa: 'ai ai, haha'  // kkkkkkkk, hahahahaha, huehuehue, asuhasuhas
};

/** Abreviações que a voz soletraria. */
export const ABREVIACOES = {
  vc: 'você', vcs: 'vocês', ce: 'cê', tb: 'também', tbm: 'também', pq: 'porque', q: 'que', oq: 'o que',
  blz: 'beleza', vlw: 'valeu', flw: 'falou', tmj: 'tamo junto', mds: 'meu Deus', pfv: 'por favor', pfvr: 'por favor',
  obg: 'obrigada', obgd: 'obrigada', hj: 'hoje', td: 'tudo', tds: 'todos', mt: 'muito', mto: 'muito', mta: 'muita',
  ngm: 'ninguém', cmg: 'comigo', ctg: 'contigo', ctz: 'certeza', vdd: 'verdade', nd: 'nada', dnv: 'de novo',
  msm: 'mesmo', qnd: 'quando', qdo: 'quando', qm: 'quem', bjs: 'beijos', bj: 'beijo', sdds: 'saudades',
  sdd: 'saudade', glr: 'galera', fds: 'fim de semana', slk: 'cê é louco', sla: 'sei lá', tlgd: 'tá ligado',
  nn: 'não', ñ: 'não', kd: 'cadê', msg: 'mensagem', msgs: 'mensagens', gp: 'grupo', adm: 'administrador',
  adms: 'administradores'
};

const semAcento = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * Diz se a palavra é uma risada escrita e de que tamanho.
 * Devolve 'suave', 'media', 'longa' ou null.
 */
export function tipoDeRisada(palavra) {
  const original = String(palavra || '');
  const p = semAcento(original).toLowerCase();
  if (p.length < 2 || /[^a-z]/.test(p)) return null;
  const porTamanho = (n, media, longa) => (n >= longa ? 'longa' : n >= media ? 'media' : 'suave');

  // kk, kkkk, kkkkkkkkk
  if (/^k{2,}$/.test(p)) return porTamanho(p.length, 3, 7);
  // rs (só minúsculo, para não pegar a sigla RS), rsrs, rsrsrs
  if (p === 'rs') return original === 'rs' ? 'suave' : null;
  if (/^(rs){2,}r?$/.test(p)) return 'suave';
  // kakaka, kekeke, kskskss, kkkkj, ksksk
  // (precisa de 3 "k" com vogal no meio, para não pegar nomes como Kaká e Kika)
  if (/^[ksj]{3,}$/.test(p) && (p.match(/k/g) || []).length >= 2) return porTamanho(p.length, 3, 10);
  if (/^(?:k+[ae]?){3,}$/.test(p)) return porTamanho(p.length, 3, 9);
  // hehe, hihi (risadinha) • haha, hoho, huhu, ahahah, hahahaha
  if (/^(he|hi){2,}h?$/.test(p)) return porTamanho(p.length, 7, 11);
  if (/^a?(ha|ho|hu){2,}h?$/.test(p) || /^(ah|uh){2,}a?$/.test(p)) return porTamanho(p.length, 2, 8);
  // huehue, huahua, hauhau
  if (/^(hu[ae]|hau|uha|hue){2,}[hue]{0,2}$/.test(p)) return porTamanho(p.length, 2, 9);
  // jajaja, jejeje ("jaja" fica de fora: é "já já")
  if (/^(ja|je){3,}$/.test(p)) return porTamanho(p.length, 2, 8);
  // asuhasuhas, ashuashua, auhsuahs (teclado batido)
  if (p.length >= 6 && /^[ahsu]+$/.test(p) && (p.match(/h/g) || []).length >= 2 && /s/.test(p) && /u/.test(p)) {
    return porTamanho(p.length, 2, 10);
  }
  return null;
}

const MARCA = '\u0001'; // marca interna onde havia uma risada

/** Tira emojis, carinhas, enfeites e símbolos que a voz leria errado. */
export function removerEmojisESimbolos(texto) {
  return String(texto || '')
    .normalize('NFC')
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    // links, e-mails e marcações de pessoas (@5511999999999)
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ')
    .replace(/\b[a-z0-9-]+\.(?:com(?:\.br)?|net|org|gg|io)\b(?:\/\S*)?/gi, ' ')
    .replace(/\S+@\S+\.\S+/g, ' ')
    .replace(/@\d{5,}/g, ' ')
    // emojis: figuras, bandeiras, tons de pele, teclas e os conectores invisíveis
    .replace(/[#*0-9]\uFE0F?\u20E3/gu, ' ')
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]/gu, ' ')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFE00-\uFE0F\uFEFF]/g, '')
    // carinhas de teclado: :) ;D xD <3 ^^ T_T ¬¬ :3 :'(
    .replace(/(^|\s)(?:[:;=]['’^-]?[)(\]\[DPpOo3*|\\/]+|[xX]D+|[)(]+['’^-]?[:;=]|<\/?3+|\^[_.-]?\^|[Tt;ç]_+[Tt;ç]|[oO>-][_.][oO<-]|¬+\s?¬+|u_u|n_n)(?=\s|$|[.,!?])/g, '$1 ')
    // símbolos que têm leitura
    .replace(/(\d)\s*%/g, '$1 por cento')
    .replace(/R\$\s*(\d+)(?:[.,](\d{2}))?/g, (_, r, c) => `${r} reais${c && c !== '00' ? ` e ${c} centavos` : ''}`)
    .replace(/\s&\s/g, ' e ')
    .replace(/(\d)\s*\+\s*(\d)/g, '$1 mais $2')
    .replace(/\+(\d)/g, ' mais $1')
    .replace(/(\d)\s*=\s*(\d)/g, '$1 igual a $2')
    .replace(/\be\/ou\b/gi, 'e ou')
    .replace(/(\p{L})\/(\p{L})/gu, '$1 ou $2')
    .replace(/\bn[º°]\s*/gi, 'número ')
    .replace(/(\d)[º°]/g, '$1')
    // travessões e reticências viram pausa
    .replace(/\s[-–—]+\s/g, ', ')
    .replace(/…/g, '...')
    // tudo que sobrou de símbolo, enfeite e marcação do WhatsApp
    .replace(/[*_~`#>|<\\^{}\[\]()"“”«»‘’´¨•·§¬=+@$%&]/g, ' ')
    .replace(/(?<!\d)\/|\/(?!\d)/g, ' ')
    .replace(/[\p{S}\p{Co}\p{Cn}]/gu, ' ')
    .replace(/[\u2500-\u27BF\u2190-\u21FF\u2B00-\u2BFF\u3000-\u303F]/g, ' ');
}

/**
 * Troca cada risada por uma pausa (no meio da frase) ou por uma interjeição
 * curta (no começo, no fim ou sozinha).
 */
export function trocarRisadas(texto, falas = RISADAS_FALADAS) {
  const ordem = { suave: 1, media: 2, longa: 3 };
  const tipos = [];
  // 1) marca as risadas
  let t = String(texto || '').replace(/[\p{L}\p{M}]+/gu, (palavra) => {
    const tipo = tipoDeRisada(palavra);
    if (!tipo) return palavra;
    tipos.push(tipo);
    return MARCA;
  });
  if (!tipos.length) return t;
  // 2) risadas seguidas ("kkkk hahaha") contam como uma só, a maior
  let i = 0;
  const grupos = [];
  t = t.replace(new RegExp(`${MARCA}(?:[\\s,.!?]*${MARCA})*`, 'g'), (bloco) => {
    const n = bloco.split(MARCA).length - 1;
    const doBloco = tipos.slice(i, i + n);
    i += n;
    grupos.push(doBloco.sort((a, b) => ordem[b] - ordem[a])[0]);
    return MARCA;
  });
  // 3) decide: pausa ou interjeição
  let g = 0;
  const partes = t.split(MARCA);
  let saida = partes[0];
  for (let k = 1; k < partes.length; k += 1) {
    const antes = partes[k - 1];
    const depois = partes[k];
    const temAntes = /[\p{L}\p{N}][^.!?\n]*$/u.test(antes);
    const temDepois = /^[^.!?\n]*[\p{L}\p{N}]/u.test(depois);
    const fala = falas[grupos[g]] || falas.media || '';
    g += 1;
    if (temAntes && temDepois) saida = `${saida.replace(/[\s,]+$/, '')}, ${depois.replace(/^[\s,]+/, '')}`;
    else if (temAntes) saida = `${saida.replace(/[\s,]+$/, '')}, ${fala}${depois}`;
    else if (temDepois) saida = `${saida}${fala}, ${depois.replace(/^[\s,]+/, '')}`;
    else saida = `${saida}${fala}${depois}`;
  }
  return saida;
}

/** Abre abreviações e encurta letras esticadas ("oiiiii" vira "oi"). */
export function normalizarPalavras(texto, abreviacoes = ABREVIACOES) {
  return String(texto || '').replace(/[\p{L}\p{M}]+/gu, (palavra) => {
    const chave = palavra.toLowerCase();
    const sigla = palavra.length > 1 ? palavra === palavra.toUpperCase() : palavra !== chave;
    // Em maiúsculas é sigla (MT, GP, TD): fica como está.
    if (Object.hasOwn(abreviacoes, chave) && !sigla) return abreviacoes[chave];
    if (sigla && palavra.length <= 4) return palavra; // III, SSS
    // "oiiiii" → "oi", "nãooooo" → "não", "simmmm" → "sim" (mantém "rr" e "ss")
    return palavra.replace(/(\p{L})\1{2,}/giu, '$1');
  });
}

/** Arruma espaços e pontuação para a fala ter pausas naturais. */
export function arrumarPontuacao(texto) {
  let t = String(texto || '')
    .replace(/\s+/g, ' ')
    .replace(/([!?])[!?]+/g, (m) => (m.includes('?') ? '?' : '!'))
    .replace(/\.{2,}/g, '...')
    .replace(/,{2,}/g, ',')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/([,;:])(?=[.!?])/g, '')
    .replace(/(\.\.\.|[.!?])[,;:]+/g, '$1')
    .replace(/,(\S)/g, ', $1')
    .replace(/([.!?])(?=[\p{L}])/gu, '$1 ')
    .replace(/(\d), (\d)/g, '$1,$2')
    .replace(/^[\s,.;:!?-]+/, '')
    .replace(/[\s,;:-]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t && !/[.!?]$/.test(t)) t += '.';
  return t;
}

/**
 * Deixa o texto pronto para virar áudio. Devolve '' quando não sobra nada
 * para falar (por exemplo, uma mensagem só de emojis).
 */
export function prepararTextoParaVoz(texto, opcoes = {}) {
  let t = removerEmojisESimbolos(texto);
  t = trocarRisadas(t, opcoes.risadas || RISADAS_FALADAS);
  t = normalizarPalavras(t, opcoes.abreviacoes || ABREVIACOES);
  t = arrumarPontuacao(t);
  return /[\p{L}\p{N}]/u.test(t) ? t : '';
}

export default prepararTextoParaVoz;
