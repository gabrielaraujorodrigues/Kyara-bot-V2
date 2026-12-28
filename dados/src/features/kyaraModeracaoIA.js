// 🛡️ KYARA MODERAÇÃO COM IA
// A Kyara lê a mensagem junto com o assunto do grupo e decide, com IA, se
// houve infração de verdade:
//  - chamar membro para o privado (PV);
//  - divulgar outro grupo, canal ou comunidade;
//  - link suspeito;
//  - conversa maliciosa (golpe, assédio, ameaça, pedido de dados ou de fotos).
//
// Antes de punir, a IA confere se é só brincadeira entre membros. Regras fixas
// (não dependem da IA):
//  - administrador e dono nunca são avisados nem removidos;
//  - mensagem dirigida a um administrador (resposta ou marcação) nunca remove;
//  - brincadeira nunca é punida;
//  - sem resposta clara da IA, ninguém é punido por este módulo.
//
// Infração real de membro comum: aviso natural (leve) ou remoção (grave, ou
// repetida depois do aviso).
//
// Só mensagens com algum sinal de suspeita vão para a IA (veja
// `suspeitasDaMensagem`), para não gastar IA com conversa normal.
// Quem liga/desliga e guarda os avisos é o kyaraInteracao.js (comando "moderacao").

import { normalizarTexto } from './kyaraGuardiao.js';
import { textoDaMensagemInteira, linksDaMensagem, ehVendaOuGolpe } from './kyaraAntiSpam.js';
import { responderComIA, contextoDoGrupo } from './kyaraConversa.js';

export const REGRAS_MODERACAO = {
  avisosAntesDeRemover: 1,              // infração leve: 1 aviso; na próxima, remove
  validadeDoAvisoMs: 24 * 60 * 60 * 1000, // o aviso "vence" depois de 24h
  esperaPorPessoaMs: 20 * 1000           // no máximo 1 análise a cada 20s por pessoa
};

export const TIPOS = ['pv', 'divulgacao', 'link', 'malicioso'];

/* ───────────────────────────── Regras puras ───────────────────────────── */

const SINAIS = {
  pv: [
    /\b(chama|chamar|chame|chamei|chamo|chamando|vem|vamos|vamo|bora|fala|falar|falo|manda|mandar|mandei|responde|olha|te espero|to te esperando|continua|continuar|conversar|conversa)\b.{0,30}\b(pv|pvd|privado|priv|inbox|dm|direct)\b/,
    /\b(no|pro|meu|seu|teu|te chamei no|olha o) (pv|pvd|privado)\b/,
    /\b(me chama|te chamo|posso te chamar|vou te chamar|te chamei)\b/,
    /\b(passa|manda|me da|qual) (o )?(seu|teu) (numero|zap|whats|whatsapp|insta|contato)\b/
  ],
  divulgacao: [
    /\b(entra|entrem|entrar|entre|participa|participem|participar|vem|venham|conhece|conhecam)\b.{0,40}\b(grupo|gp|canal|comunidade|servidor)\b/,
    /\b(meu|nosso|outro|novo|melhor) (grupo|gp|canal|servidor)\b/,
    /\b(grupo|gp|canal|comunidade)\b.{0,40}\b(link|convite|vagas|entrar|na bio|no pv|no privado)\b/,
    /\b(link|convite)\b.{0,25}\b(grupo|gp|canal|comunidade)\b/,
    /\b(divulga|divulgando|divulgacao|divulgar)\b/
  ],
  malicioso: [
    /\b(nudes?|pack|foto intima|fotos intimas|video intimo|manda foto|me manda foto|chamada de video)\b/,
    /\b(quantos anos (voce|vc|tu) tem|mora (sozinha|sozinho)|ta (sozinha|sozinho)|onde (voce|vc|tu) mora)\b/,
    /\b(sei onde (voce|vc|tu) mora|vou te (pegar|achar|matar|bater|expor)|vai se arrepender|vou vazar|vou expor)\b/,
    /\b(codigo (que chegou|de verificacao|do whatsapp|sms)|senha|cpf|dados do cartao|numero do cartao|chave pix)\b/,
    /\b(renda extra|ganhar dinheiro|ganhe dinheiro|lucro (garantido|diario)|investimento|investir|multiplico|dobro (seu|teu) (pix|dinheiro)|pix premiado|sorteio de pix|emprestimo|trabalhe de casa)\b/
  ]
};

/**
 * Quais suspeitas a mensagem levanta: lista com 'pv', 'divulgacao', 'link', 'malicioso'.
 * Lista vazia = conversa normal, a IA nem é chamada.
 */
export function suspeitasDaMensagem(texto, { temLink = false } = {}) {
  const t = ` ${normalizarTexto(texto)} `.replace(/\s+/g, ' ');
  const achadas = [];
  if (t.trim().length >= 4) {
    for (const tipo of ['pv', 'divulgacao', 'malicioso']) {
      if (SINAIS[tipo].some((regra) => regra.test(t))) achadas.push(tipo);
    }
    if (!achadas.includes('malicioso') && ehVendaOuGolpe(texto)) achadas.push('malicioso');
  }
  if (temLink) achadas.push('link');
  return achadas;
}

/** Monta o pedido para a IA julgar a mensagem. */
export function montarPedidoDeJulgamento({ texto, nome = '', contexto = '', suspeitas = [], respondendoA = '', alvoEhAdmin = false, nomeBot = 'Kyara' }) {
  const sistema = [
    `Você é ${nomeBot}, administradora experiente de um grupo de WhatsApp brasileiro. Sua tarefa agora é julgar UMA mensagem de um membro comum, olhando o contexto da conversa.`,
    'Infrações que existem neste grupo:',
    '- "pv": chamar ou insistir para levar um membro para o privado, pedir número ou contato de quem não deu abertura.',
    '- "divulgacao": divulgar ou convidar para outro grupo, canal, comunidade ou servidor.',
    '- "link": link suspeito (golpe, aposta, pirâmide, phishing, convite, encurtador sem explicação). Link normal dentro do assunto da conversa NÃO é infração.',
    '- "malicioso": golpe, venda enganosa, assédio, ameaça, pedido de fotos íntimas, de senha, código ou dados pessoais, aliciamento.',
    'Antes de condenar, veja se é só brincadeira, zoeira ou conversa combinada entre membros que já estavam se falando (risadas, tom de piada, a outra pessoa entrou na brincadeira, os dois já são próximos). Brincadeira NÃO é infração.',
    'Na dúvida, não é infração. Só marque infração quando a intenção estiver clara no texto e no contexto.',
    'Gravidade: "leve" merece só um aviso (primeira vez, sem má-fé clara). "grave" é golpe, link malicioso, divulgação insistente, assédio ou ameaça.',
    'Responda SOMENTE com um JSON, sem mais nada, neste formato:',
    '{"infracao": true|false, "tipo": "pv"|"divulgacao"|"link"|"malicioso"|"nenhum", "brincadeira": true|false, "gravidade": "leve"|"grave", "motivo": "frase curta", "aviso": "o que você diria no grupo para a pessoa, em uma frase curta, informal e firme, sem emoji"}'
  ].join('\n');
  const usuario = [
    contexto ? `Últimas mensagens do grupo:\n${contexto}` : 'Sem mensagens anteriores registradas.',
    respondendoA ? `A mensagem responde a esta: "${String(respondendoA).slice(0, 200)}"` : '',
    alvoEhAdmin ? 'A pessoa está falando com um administrador do grupo.' : '',
    suspeitas.length ? `Sinais que chamaram atenção: ${suspeitas.join(', ')}.` : '',
    `Mensagem a julgar, enviada por ${nome || 'um membro'} (membro comum):\n"${String(texto).slice(0, 700)}"`
  ].filter(Boolean).join('\n\n');
  return [{ role: 'system', content: sistema }, { role: 'user', content: usuario }];
}

/** Lê o JSON que a IA devolveu. Devolve null quando a resposta não dá para confiar. */
export function lerVeredito(bruto) {
  const texto = String(bruto || '').replace(/<think>[\s\S]*?<\/think>/gi, ' ');
  const inicio = texto.indexOf('{');
  const fim = texto.lastIndexOf('}');
  if (inicio < 0 || fim <= inicio) return null;
  let dados;
  try { dados = JSON.parse(texto.slice(inicio, fim + 1)); } catch { return null; }
  if (!dados || typeof dados !== 'object' || typeof dados.infracao !== 'boolean') return null;
  const tipo = TIPOS.includes(dados.tipo) ? dados.tipo : 'nenhum';
  return {
    infracao: dados.infracao === true && tipo !== 'nenhum',
    tipo,
    brincadeira: dados.brincadeira === true,
    gravidade: dados.gravidade === 'grave' ? 'grave' : 'leve',
    motivo: String(dados.motivo || '').replace(/\s+/g, ' ').trim().slice(0, 160),
    aviso: String(dados.aviso || '').replace(/[*_~`#]/g, '').replace(/\s+/g, ' ').trim().slice(0, 220)
  };
}

/** Avisos que ainda valem (dentro da validade). */
export function avisosValidos(avisos = [], agora = Date.now(), regras = REGRAS_MODERACAO) {
  return (avisos || []).filter((quando) => agora - quando < regras.validadeDoAvisoMs);
}

/**
 * Decide o que fazer: 'nada', 'avisar' ou 'remover'.
 *  - admin, dono, brincadeira ou veredito ausente → nada
 *  - falando com admin → no máximo aviso
 *  - leve → aviso; depois do(s) aviso(s), remove
 *  - grave → remove
 *  - bot sem ser admin, ou modo "só aviso" → no máximo aviso
 */
export function decidirAcao({
  veredito, ehAdmin = false, ehDono = false, alvoEhAdmin = false,
  avisosAnteriores = 0, botEhAdmin = true, soAviso = false
} = {}, regras = REGRAS_MODERACAO) {
  if (ehAdmin || ehDono) return 'nada';
  if (!veredito || !veredito.infracao || veredito.brincadeira) return 'nada';
  const podeRemover = botEhAdmin && !soAviso && !alvoEhAdmin;
  if (!podeRemover) return 'avisar';
  if (veredito.gravidade === 'grave') return 'remover';
  return avisosAnteriores >= regras.avisosAntesDeRemover ? 'remover' : 'avisar';
}

const AVISOS_PRONTOS = {
  pv: ['aqui a gente conversa no grupo, sem chamar ninguém no privado, tá?', 'sem chamar o pessoal no pv, por favor. Fala aqui mesmo.'],
  divulgacao: ['divulgação de outro grupo não rola aqui, beleza?', 'aqui não é lugar de divulgar grupo. Segura aí.'],
  link: ['esse tipo de link não pode aqui, tá? Evita.', 'link assim não rola no grupo. Se repetir, sai.'],
  malicioso: ['esse papo não é pra cá. Para por aí.', 'aqui não, tá? Mais uma dessas e você sai do grupo.']
};

/** Texto do aviso: o que a IA sugeriu ou, na falta, uma frase pronta. */
export function textoDoAviso(veredito, sorteio = Math.random()) {
  if (veredito?.aviso && veredito.aviso.length >= 8) return veredito.aviso;
  const lista = AVISOS_PRONTOS[veredito?.tipo] || AVISOS_PRONTOS.malicioso;
  return lista[Math.floor(sorteio * lista.length) % lista.length];
}

const NOMES_DOS_TIPOS = {
  pv: 'chamar membro no privado', divulgacao: 'divulgação de outro grupo', link: 'link suspeito', malicioso: 'conversa maliciosa'
};
export function nomeDoTipo(tipo) { return NOMES_DOS_TIPOS[tipo] || 'infração'; }

/* ───────────────────────────── IA ───────────────────────────── */

const numeroDe = (jid) => String(jid || '').split('@')[0].split(':')[0];

/** Números (e LIDs) dos administradores do grupo. Lista vazia se não der para consultar. */
export async function adminsDoGrupo(sock, grupo) {
  const meta = await sock.groupMetadata?.(grupo).catch(() => null);
  const admins = new Set();
  for (const p of meta?.participants || []) {
    if (!p?.admin) continue;
    for (const id of [p.id, p.jid, p.lid, p.phoneNumber]) if (id) admins.add(numeroDe(id));
  }
  return admins;
}

/** Pede o julgamento para a IA. Devolve o veredito ou null (IA fora do ar ou resposta confusa). */
export async function julgarComIA(pedido, pedirIA = responderComIA) {
  try {
    const { texto, origem } = await pedirIA(pedido, '', '', '', (bruto) => String(bruto || ''));
    if (origem === 'pronta') return null;
    return lerVeredito(texto);
  } catch {
    return null;
  }
}

const ultimaAnalise = new Map(); // grupo:pessoa → quando
const removidos = new Map(); // grupo:pessoa → quando foi removido

/** Anota a remoção, para análises que ainda estavam na fila não punirem de novo. */
export function marcarRemocao(grupo, pessoa) {
  if (removidos.size > 500) removidos.delete(removidos.keys().next().value);
  removidos.set(`${grupo}:${pessoa}`, Date.now());
}

/**
 * Analisa a mensagem e aplica a decisão.
 * Devolve { acao: 'nada'|'avisar'|'remover', veredito } ou null quando a IA
 * não respondeu (quem chamou decide o que fazer nesse caso).
 * `avisosAnteriores` pode ser uma função: ela é lida só depois da resposta da IA.
 * `aoDecidir(acao)` é chamado antes de qualquer envio, para anotar o aviso na hora.
 */
export async function moderarComIA({
  sock, info, grupo, pessoa, nome = '', suspeitas = [], botEhAdmin = false, soAviso = false,
  avisosAnteriores = 0, aoDecidir, nomeBot = 'Kyara', forcar = false, pedirIA = responderComIA, agora = Date.now()
}) {
  const inicio = Date.now();
  const chave = `${grupo}:${pessoa}`;
  if (agora - (ultimaAnalise.get(chave) || 0) < REGRAS_MODERACAO.esperaPorPessoaMs && !forcar) {
    return { acao: 'nada', veredito: null };
  }
  if (ultimaAnalise.size > 500) ultimaAnalise.delete(ultimaAnalise.keys().next().value);
  ultimaAnalise.set(chave, agora);

  const texto = textoDaMensagemInteira(info.message);
  const ctx = Object.values(info.message || {}).find((v) => v && typeof v === 'object' && v.contextInfo)?.contextInfo || {};
  const citados = [ctx.participant, ...(ctx.mentionedJid || [])].filter(Boolean).map(numeroDe);
  const admins = citados.length ? await adminsDoGrupo(sock, grupo) : new Set();
  const alvoEhAdmin = citados.some((n) => admins.has(n));
  const respondendoA = ctx.quotedMessage ? textoDaMensagemInteira(ctx.quotedMessage) : '';

  const veredito = await julgarComIA(montarPedidoDeJulgamento({
    texto, nome, contexto: contextoDoGrupo(grupo), suspeitas, respondendoA, alvoEhAdmin, nomeBot
  }), pedirIA);
  if (!veredito) return null;

  // Lê os avisos agora, e não antes da análise: outra mensagem da mesma pessoa
  // pode ter sido julgada enquanto a IA pensava. Entre esta leitura e o
  // `aoDecidir` não pode haver `await`.
  const anteriores = typeof avisosAnteriores === 'function' ? avisosAnteriores() : avisosAnteriores;
  const acao = decidirAcao({ veredito, alvoEhAdmin, avisosAnteriores: anteriores, botEhAdmin, soAviso });
  const numero = numeroDe(pessoa);
  if (acao === 'nada') {
    console.log(`[MODERAÇÃO IA] Liberado (${veredito.brincadeira ? 'brincadeira' : 'sem infração'}): ${numero}`);
    return { acao, veredito };
  }

  // A pessoa foi removida enquanto esta mensagem era analisada: só apaga.
  const jaSaiu = (removidos.get(chave) || 0) >= inicio;
  if (!jaSaiu) {
    if (acao === 'remover') marcarRemocao(grupo, pessoa);
    aoDecidir?.(acao);
  }

  if (botEhAdmin) { try { await sock.sendMessage(grupo, { delete: info.key }); } catch {} }
  if (jaSaiu) return { acao: 'nada', veredito };
  if (acao === 'remover') {
    let removido = false;
    try { await sock.groupParticipantsUpdate(grupo, [pessoa], 'remove'); removido = true; } catch {}
    try {
      await sock.sendMessage(grupo, {
        text: removido
          ? `🚫 @${numero} saiu do grupo: ${nomeDoTipo(veredito.tipo)}.`
          : `🚫 @${numero}, ${textoDoAviso(veredito)}`,
        mentions: [pessoa]
      });
    } catch {}
  } else {
    try { await sock.sendMessage(grupo, { text: `@${numero}, ${textoDoAviso(veredito)}`, mentions: [pessoa] }); } catch {}
  }
  console.log(`[MODERAÇÃO IA] ${acao} (${veredito.tipo}, ${veredito.gravidade}) em ${grupo}: ${numero} — ${veredito.motivo}`);
  return { acao, veredito };
}

/** Só para os testes: zera o controle de espera por pessoa. */
export function limparEsperaDaModeracao() { ultimaAnalise.clear(); removidos.clear(); }
