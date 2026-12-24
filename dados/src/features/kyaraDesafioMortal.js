// ☠️ KYARA DESAFIO MORTAL
// Uma brincadeira "tudo ou nada": quem perde é removido do grupo pela Kyara.
//
// 1) Desafio do dia (1 vez por dia, lançado pela agenda da interação):
//    a Kyara manda o áudio "Começou o desafio mortal...", marca pessoas
//    sorteadas (membros e administradores) e abre as inscrições. Só joga
//    quem digitar "entrar": ninguém é removido por estar dormindo ou fora
//    do WhatsApp. A cada rodada, o primeiro que acerta se salva; o último
//    que sobrar é removido.
// 2) Duelo: /desafiomortal @pessoa. Se a pessoa aceitar, os dois disputam
//    uma pergunta e quem perder é removido.
//
// Comandos:
//   desafiomortal @pessoa   → chama alguém para o duelo
//   desafiomortal agora     → (admins) lança o desafio do grupo agora
//   desafiomortal on | off  → (admins) liga ou desliga neste grupo
//
// O dono do bot, a própria Kyara e o criador do grupo nunca são removidos.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ESTADO_FILE = path.resolve(__dirname, '..', '..', 'database', 'desafio-mortal.json');
const AUDIO_INICIO = path.resolve(__dirname, '..', '..', 'midias', 'interacao', 'desafio-mortal.ogg');
const QUIZ_FILE = path.resolve(__dirname, '..', 'funcs', 'json', 'quiz.json');

export const REGRAS_DESAFIO = {
  sorteados: 5,                    // quantas pessoas a Kyara marca no desafio do dia
  maxJogadores: 8,
  inscricaoMs: 3 * 60 * 1000,      // tempo para digitar "entrar"
  aceiteMs: 2 * 60 * 1000,         // tempo para aceitar um duelo
  respostaMs: 45 * 1000,           // tempo de cada pergunta
  maxSemResposta: 2                // perguntas sem acerto antes de decidir no sorteio
};

const numeroDe = (jid) => String(jid || '').split('@')[0].split(':')[0];
const idsDe = (p) => [...new Set((typeof p === 'string' ? [p] : [p?.id, p?.jid, p?.lid, p?.phoneNumber, p?.pn]).map(numeroDe).filter(Boolean))];
const embaralhar = (lista) => [...lista].sort(() => Math.random() - 0.5);

/* ───────────────────────────── Regras puras ───────────────────────────── */

/** Deixa a resposta comparável: minúsculas, sem acento, sem pontuação. */
export function normalizarResposta(texto) {
  return String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** A resposta bate com alguma das respostas certas? */
export function respostaCerta(desafio, texto) {
  const r = normalizarResposta(texto);
  if (!r) return false;
  return (desafio?.respostas || []).some((certa) => {
    const c = normalizarResposta(certa);
    return r === c || (c.length >= 4 && r.split(' ').includes(c)) || (c.includes(' ') && r.includes(c));
  });
}

/** Sorteia quem a Kyara vai marcar (sem a própria Kyara). */
export function sortearJogadores(participantes, idsDoBot = [], quantos = REGRAS_DESAFIO.sorteados) {
  return embaralhar((participantes || []).filter((p) => !idsDe(p).some((id) => idsDoBot.includes(id)))).slice(0, quantos);
}

/** Quem não pode ser removido: criador do grupo, dono do bot e a própria Kyara. */
export function ehImortal(participante, { idsDoBot = [], idsDoDono = [] } = {}) {
  const ids = idsDe(participante);
  return participante?.admin === 'superadmin' || ids.some((id) => idsDoBot.includes(id) || idsDoDono.includes(id));
}

const PALAVRAS = ['abacaxi', 'girassol', 'borboleta', 'computador', 'chocolate', 'guitarra', 'elefante', 'travesseiro',
  'biblioteca', 'relampago', 'cachoeira', 'bicicleta', 'paralelepipedo', 'esmeralda', 'tartaruga', 'astronauta',
  'melancia', 'vassoura', 'fantasma', 'dinossauro', 'escorpiao', 'labirinto', 'pirulito', 'foguete'];

let quizCache = null;
function perguntasDoQuiz() {
  if (quizCache) return quizCache;
  try {
    const bruto = JSON.parse(fs.readFileSync(QUIZ_FILE, 'utf8'));
    quizCache = Object.values(bruto).flat().filter((x) => x?.p && Array.isArray(x.r) && x.r.length);
  } catch { quizCache = []; }
  return quizCache;
}

/** Cria uma brincadeira ou pergunta: { tipo, texto, respostas, gabarito }. */
export function criarDesafio(sorteio = Math.random) {
  const tipos = ['quiz', 'quiz', 'conta', 'embaralhada', 'digitar'];
  let tipo = tipos[Math.floor(sorteio() * tipos.length)];
  const quiz = perguntasDoQuiz();
  if (tipo === 'quiz' && !quiz.length) tipo = 'conta';

  if (tipo === 'quiz') {
    const q = quiz[Math.floor(sorteio() * quiz.length)];
    return { tipo, texto: `🧠 *Pergunta:* ${q.p}`, respostas: q.r, gabarito: q.d || q.r[0] };
  }
  if (tipo === 'conta') {
    const a = 6 + Math.floor(sorteio() * 14);
    const b = 3 + Math.floor(sorteio() * 9);
    const c = 5 + Math.floor(sorteio() * 40);
    const total = a * b + c;
    return { tipo, texto: `🧮 *Conta rápida:* quanto é ${a} × ${b} + ${c}?`, respostas: [String(total)], gabarito: String(total) };
  }
  const palavra = PALAVRAS[Math.floor(sorteio() * PALAVRAS.length)];
  if (tipo === 'embaralhada') {
    let letras = palavra;
    for (let i = 0; i < 5 && letras === palavra; i += 1) letras = embaralhar(palavra.split('')).join('');
    return { tipo, texto: `🔤 *Palavra embaralhada:* ${letras.toUpperCase().split('').join(' ')}\nQual é a palavra?`, respostas: [palavra], gabarito: palavra };
  }
  const frase = `${palavra} ${100 + Math.floor(sorteio() * 900)}`;
  return { tipo: 'digitar', texto: `⚡ *Mais rápido no gatilho:* digite exatamente\n\n${frase}`, respostas: [frase], gabarito: frase };
}

/* ───────────────────────────── Estado ───────────────────────────── */

let estado = null;
function lerEstado() {
  if (estado) return estado;
  try { estado = JSON.parse(fs.readFileSync(ESTADO_FILE, 'utf8')); } catch { estado = {}; }
  if (!estado.grupos || typeof estado.grupos !== 'object') estado.grupos = {};
  return estado;
}
function salvarEstado() {
  try {
    fs.mkdirSync(path.dirname(ESTADO_FILE), { recursive: true });
    fs.writeFileSync(ESTADO_FILE, JSON.stringify(estado, null, 2));
  } catch (e) { console.error('[DESAFIO MORTAL] Erro ao salvar:', e?.message || e); }
}
export function desafioLigado(grupo) { return lerEstado().grupos[grupo]?.ativo !== false; }

const jogos = new Map(); // grupo → jogo em andamento
export function jogoEmAndamento(grupo) { return jogos.has(grupo); }

function encerrar(grupo) {
  const jogo = jogos.get(grupo);
  if (jogo) clearTimeout(jogo.timer);
  jogos.delete(grupo);
}
function agendar(jogo, ms, acao) {
  clearTimeout(jogo.timer);
  jogo.timer = setTimeout(() => {
    Promise.resolve().then(acao).catch((e) => {
      console.error('[DESAFIO MORTAL]', e?.message || e);
      encerrar(jogo.grupo);
    });
  }, ms);
  jogo.timer.unref?.();
}

const marca = (j) => `@${numeroDe(j.jid)}`;
const marcas = (lista) => lista.map(marca).join(' ');
const jidsDe = (lista) => lista.map((j) => j.jid);
const jogadorDe = (lista, ids) => lista.find((j) => j.ids.some((id) => ids.includes(id)));

async function dadosDoGrupo(sock, grupo) {
  const meta = await sock.groupMetadata(grupo).catch(() => null);
  const idsDoBot = [sock?.user?.id, sock?.user?.lid].map(numeroDe).filter(Boolean);
  const participantes = meta?.participants || [];
  const botEhAdmin = participantes.some((m) => m.admin && idsDe(m).some((id) => idsDoBot.includes(id)));
  return { participantes, idsDoBot, botEhAdmin };
}

async function mandarAudioDeInicio(sock, grupo, mentions) {
  if (!fs.existsSync(AUDIO_INICIO)) return;
  await sock.sendMessage(grupo, {
    audio: fs.readFileSync(AUDIO_INICIO), mimetype: 'audio/ogg; codecs=opus', ptt: true,
    mentions, contextInfo: { mentionedJid: mentions }
  }).catch(() => {});
}

/* ───────────────────────────── Desafio do dia ───────────────────────────── */

/**
 * Lança o desafio do grupo: áudio, pessoas sorteadas e inscrições.
 * Devolve true quando o desafio foi lançado.
 */
export async function lancarDesafioDoGrupo(sock, grupo, { idsDoDono = [] } = {}) {
  if (!sock || !grupo || jogos.has(grupo) || !desafioLigado(grupo)) return false;
  const { participantes, idsDoBot, botEhAdmin } = await dadosDoGrupo(sock, grupo);
  // Sem ser administradora a Kyara não consegue remover: o desafio não começa.
  if (!botEhAdmin || participantes.length < 3) return false;

  const sorteados = sortearJogadores(participantes, idsDoBot).map((p) => ({ jid: p.id || p.jid || p.lid, ids: idsDe(p) })).filter((j) => j.jid);
  if (sorteados.length < 2) return false;

  const jogo = { grupo, tipo: 'grupo', fase: 'inscricao', sorteados, jogadores: [], idsDoDono, semResposta: 0, rodada: 0 };
  jogos.set(grupo, jogo);

  const mentions = jidsDe(sorteados);
  await mandarAudioDeInicio(sock, grupo, mentions);
  await sock.sendMessage(grupo, {
    text: `☠️ *DESAFIO MORTAL* ☠️\n\nSorteados de hoje: ${marcas(sorteados)}\n\n` +
      '✍️ Digitem *entrar* em até *3 minutos* para jogar. Quem não foi sorteado e tiver coragem também pode digitar *entrar*.\n' +
      '🎯 A cada rodada, o primeiro que acertar se salva.\n' +
      '💀 *Tudo ou nada:* o último que sobrar é removido do grupo.',
    mentions
  });
  agendar(jogo, REGRAS_DESAFIO.inscricaoMs, () => fecharInscricoes(sock, jogo));
  return true;
}

async function fecharInscricoes(sock, jogo) {
  if (jogos.get(jogo.grupo) !== jogo || jogo.fase !== 'inscricao') return;
  if (jogo.jogadores.length < 2) {
    encerrar(jogo.grupo);
    await sock.sendMessage(jogo.grupo, {
      text: '☠️ Desafio mortal cancelado: faltou coragem (precisava de pelo menos 2 jogadores). Ninguém foi removido. Amanhã tem mais!'
    }).catch(() => {});
    return;
  }
  await sock.sendMessage(jogo.grupo, {
    text: `🔒 Inscrições encerradas! Jogadores: ${marcas(jogo.jogadores)}\nValendo a permanência no grupo...`,
    mentions: jidsDe(jogo.jogadores)
  }).catch(() => {});
  await novaRodada(sock, jogo);
}

/* ───────────────────────────── Duelo ───────────────────────────── */

async function chamarParaDuelo(sock, grupo, desafiante, alvo, idsDoDono) {
  const jogo = { grupo, tipo: 'duelo', fase: 'aceite', desafiante, alvo, jogadores: [], idsDoDono, semResposta: 0, rodada: 0 };
  jogos.set(grupo, jogo);
  await sock.sendMessage(grupo, {
    text: `☠️ *DESAFIO MORTAL — DUELO* ☠️\n\n${marca(alvo)}, você foi desafiado(a) por ${marca(desafiante)}!\n\n` +
      'Digite *aceito* em até *2 minutos* para duelar, ou *recuso* para fugir.\n' +
      '💀 *Tudo ou nada:* quem perder é removido do grupo.',
    mentions: [alvo.jid, desafiante.jid]
  });
  agendar(jogo, REGRAS_DESAFIO.aceiteMs, async () => {
    if (jogos.get(grupo) !== jogo || jogo.fase !== 'aceite') return;
    encerrar(grupo);
    await sock.sendMessage(grupo, {
      text: `⏰ ${marca(alvo)} não respondeu ao duelo. Desafio cancelado, ninguém foi removido.`, mentions: [alvo.jid]
    }).catch(() => {});
  });
}

/* ───────────────────────────── Rodadas ───────────────────────────── */

async function novaRodada(sock, jogo) {
  if (jogos.get(jogo.grupo) !== jogo) return;
  if (jogo.jogadores.length <= 1) return finalizar(sock, jogo, jogo.jogadores[0]);
  jogo.fase = 'pergunta';
  jogo.rodada += 1;
  jogo.desafio = criarDesafio();
  await sock.sendMessage(jogo.grupo, {
    text: `☠️ *Rodada ${jogo.rodada}* — ${marcas(jogo.jogadores)}\n\n${jogo.desafio.texto}\n\n⏱️ ${REGRAS_DESAFIO.respostaMs / 1000} segundos. O primeiro que acertar se salva!`,
    mentions: jidsDe(jogo.jogadores)
  });
  agendar(jogo, REGRAS_DESAFIO.respostaMs, () => tempoEsgotado(sock, jogo));
}

async function tempoEsgotado(sock, jogo) {
  if (jogos.get(jogo.grupo) !== jogo || jogo.fase !== 'pergunta') return;
  jogo.fase = 'intervalo';
  jogo.semResposta += 1;
  if (jogo.semResposta >= REGRAS_DESAFIO.maxSemResposta) {
    const perdedor = jogo.jogadores[Math.floor(Math.random() * jogo.jogadores.length)];
    await sock.sendMessage(jogo.grupo, {
      text: `⏰ Ninguém acertou de novo (era *${jogo.desafio.gabarito}*).\n🎲 Então é na sorte... a roleta parou em ${marca(perdedor)}!`,
      mentions: [perdedor.jid]
    }).catch(() => {});
    return finalizar(sock, jogo, perdedor);
  }
  await sock.sendMessage(jogo.grupo, {
    text: `⏰ Tempo esgotado! A resposta era *${jogo.desafio.gabarito}*.\nMais uma sem acerto e eu decido no sorteio. Próxima pergunta...`
  }).catch(() => {});
  agendar(jogo, 4000, () => novaRodada(sock, jogo));
}

async function acertou(sock, jogo, jogador, info) {
  jogo.fase = 'intervalo';
  clearTimeout(jogo.timer);
  jogo.semResposta = 0;
  jogo.jogadores = jogo.jogadores.filter((j) => j !== jogador);
  await sock.sendMessage(jogo.grupo, { react: { text: '✅', key: info.key } }).catch(() => {});
  if (jogo.jogadores.length === 1) {
    await sock.sendMessage(jogo.grupo, {
      text: `✅ ${marca(jogador)} acertou (*${jogo.desafio.gabarito}*) e está salvo(a)!`, mentions: [jogador.jid]
    }).catch(() => {});
    return finalizar(sock, jogo, jogo.jogadores[0]);
  }
  await sock.sendMessage(jogo.grupo, {
    text: `✅ ${marca(jogador)} acertou (*${jogo.desafio.gabarito}*) e está salvo(a)!\nAinda na corda bamba: ${marcas(jogo.jogadores)}`,
    mentions: [jogador.jid, ...jidsDe(jogo.jogadores)]
  }).catch(() => {});
  agendar(jogo, 4000, () => novaRodada(sock, jogo));
}

async function finalizar(sock, jogo, perdedor) {
  encerrar(jogo.grupo);
  if (!perdedor) return;
  const { participantes, idsDoBot, botEhAdmin } = await dadosDoGrupo(sock, jogo.grupo);
  const membro = participantes.find((m) => idsDe(m).some((id) => perdedor.ids.includes(id)));
  if (!membro) return; // já saiu do grupo
  const jid = membro.id || perdedor.jid;

  if (ehImortal(membro, { idsDoBot, idsDoDono: jogo.idsDoDono })) {
    await sock.sendMessage(jogo.grupo, {
      text: `💀 ${marca(perdedor)} perdeu o desafio mortal... mas é imortal aqui (criador do grupo ou meu dono). Escapou dessa!`,
      mentions: [perdedor.jid]
    }).catch(() => {});
    return;
  }
  if (!botEhAdmin) {
    await sock.sendMessage(jogo.grupo, {
      text: `💀 ${marca(perdedor)} perdeu o desafio mortal!\nPreciso ser administradora para remover.`, mentions: [perdedor.jid]
    }).catch(() => {});
    return;
  }
  await sock.sendMessage(jogo.grupo, {
    text: `💀 ${marca(perdedor)} perdeu o *desafio mortal*. Tudo ou nada... adeus! 👋`, mentions: [perdedor.jid]
  }).catch(() => {});
  try { await sock.groupParticipantsUpdate(jogo.grupo, [jid], 'remove'); }
  catch (e) { console.warn('[DESAFIO MORTAL] Não consegui remover:', numeroDe(jid), e?.message || e); }
}

/* ───────────────────────── Cada mensagem do grupo ───────────────────────── */

/** Lê "entrar", "aceito", "recuso" e as respostas das rodadas. */
export async function handleDesafioMortalMensagem({ sock, info, from, sender, isGroup, body }) {
  try {
    if (!isGroup || !info?.message || info.key?.fromMe) return;
    const jogo = jogos.get(from);
    if (!jogo) return;
    const texto = normalizarResposta(body);
    if (!texto) return;
    const k = info.key || {};
    const ids = [sender, k.participant, k.participantAlt, k.participantPn, k.participantLid].map(numeroDe).filter(Boolean);

    if (jogo.fase === 'inscricao' && /^(entrar|entro|eu|participar|quero jogar)$/.test(texto)) {
      if (jogadorDe(jogo.jogadores, ids)) return;
      if (jogo.jogadores.length >= REGRAS_DESAFIO.maxJogadores) return;
      const { participantes, idsDoBot } = await dadosDoGrupo(sock, from);
      const membro = participantes.find((m) => idsDe(m).some((id) => ids.includes(id)));
      if (membro && idsDe(membro).some((id) => idsDoBot.includes(id))) return;
      const jogador = { jid: membro?.id || sender, ids: [...new Set([...ids, ...(membro ? idsDe(membro) : [])])] };
      jogo.jogadores.push(jogador);
      await sock.sendMessage(from, { react: { text: '☠️', key: info.key } }).catch(() => {});
      await sock.sendMessage(from, {
        text: `☠️ ${marca(jogador)} entrou no desafio mortal! (${jogo.jogadores.length} jogador${jogo.jogadores.length > 1 ? 'es' : ''})`,
        mentions: [jogador.jid]
      }).catch(() => {});
      return;
    }

    if (jogo.fase === 'aceite' && jogo.alvo.ids.some((id) => ids.includes(id))) {
      if (/^(aceito|aceitar|bora|vamos|sim)$/.test(texto)) {
        jogo.jogadores = [jogo.desafiante, jogo.alvo];
        jogo.fase = 'intervalo';
        clearTimeout(jogo.timer);
        await mandarAudioDeInicio(sock, from, jidsDe(jogo.jogadores));
        await novaRodada(sock, jogo);
      } else if (/^(recuso|recusar|nao|fujo)$/.test(texto)) {
        encerrar(from);
        await sock.sendMessage(from, {
          text: `🐔 ${marca(jogo.alvo)} fugiu do duelo. Desafio cancelado, ninguém foi removido.`, mentions: [jogo.alvo.jid]
        }).catch(() => {});
      }
      return;
    }

    if (jogo.fase === 'pergunta') {
      const jogador = jogadorDe(jogo.jogadores, ids);
      if (jogador && respostaCerta(jogo.desafio, body)) await acertou(sock, jogo, jogador, info);
    }
  } catch (e) {
    console.error('[DESAFIO MORTAL] Mensagem:', e?.message || e);
  }
}

/* ───────────────────────────── Comando ───────────────────────────── */

export function ehComandoDesafioMortal(command) {
  return ['desafiomortal', 'desafiomorte', 'duelomortal'].includes(String(command || '').toLowerCase());
}

export async function handleComandoDesafioMortal({ sock, info, from, sender, q, isGroup, isGroupAdmin, isOwner, reply, prefix = '/', idsDoDono = [] }) {
  if (!isGroup) return reply('Esse comando é só para grupos.');
  const op = String(q || '').trim().toLowerCase();
  const st = lerEstado();
  st.grupos[from] = st.grupos[from] || { ativo: true };

  if (op === 'on' || op === 'off') {
    if (!isGroupAdmin && !isOwner) return reply('Só admins podem ligar ou desligar o desafio mortal.');
    st.grupos[from].ativo = op === 'on';
    if (op === 'off') encerrar(from);
    salvarEstado();
    return reply(`☠️ Desafio mortal ${op === 'on' ? 'ligado' : 'desligado'} neste grupo.`);
  }
  if (!desafioLigado(from)) return reply(`☠️ O desafio mortal está desligado neste grupo. Um admin liga com ${prefix}desafiomortal on`);
  if (jogos.has(from)) return reply('☠️ Já tem um desafio mortal rolando aqui. Espere acabar.');

  const { participantes, idsDoBot, botEhAdmin } = await dadosDoGrupo(sock, from);
  if (!botEhAdmin) return reply('☠️ Preciso ser administradora do grupo para o desafio mortal valer (quem perde é removido).');

  if (op === 'agora' || op === 'grupo') {
    if (!isGroupAdmin && !isOwner) return reply('Só admins podem lançar o desafio do grupo.');
    const lancou = await lancarDesafioDoGrupo(sock, from, { idsDoDono });
    return lancou ? undefined : reply('☠️ Não consegui lançar o desafio agora (o grupo precisa ter pelo menos 3 pessoas).');
  }

  // Duelo: a pessoa marcada ou a pessoa da mensagem respondida.
  const ctx = Object.values(info?.message || {}).find((v) => v && typeof v === 'object' && v.contextInfo)?.contextInfo || {};
  const alvoJid = (ctx.mentionedJid || [])[0] || ctx.participant;
  if (!alvoJid) {
    return reply(
      '☠️ *DESAFIO MORTAL*\n\n' +
      `• ${prefix}desafiomortal @pessoa — chama alguém para um duelo. Quem perder é removido.\n` +
      `• ${prefix}desafiomortal agora — (admins) lança o desafio do grupo agora.\n` +
      `• ${prefix}desafiomortal on | off — (admins) liga ou desliga.\n\n` +
      'Todo dia eu lanço um desafio sozinha e marco pessoas sorteadas. Só joga quem digitar *entrar*.'
    );
  }
  const k = info.key || {};
  const meusIds = [sender, k.participant, k.participantAlt, k.participantPn, k.participantLid].map(numeroDe).filter(Boolean);
  const eu = participantes.find((m) => idsDe(m).some((id) => meusIds.includes(id)));
  const alvo = participantes.find((m) => idsDe(m).includes(numeroDe(alvoJid)));
  if (!alvo) return reply('☠️ Essa pessoa não está no grupo.');
  if (idsDe(alvo).some((id) => idsDoBot.includes(id))) return reply('☠️ Comigo não, bebê. Eu sou a juíza.');
  if (idsDe(alvo).some((id) => meusIds.includes(id))) return reply('☠️ Você não pode se desafiar.');

  await chamarParaDuelo(sock, from,
    { jid: eu?.id || sender, ids: [...new Set([...meusIds, ...(eu ? idsDe(eu) : [])])] },
    { jid: alvo.id || alvoJid, ids: idsDe(alvo) },
    idsDoDono);
}
