// Testes das novidades: sextou, desafio mortal, frases sem repetição, TikTok e conversa.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  tarefasPendentes, diaDaSemanaBrasil, proximaFraseParado, FRASES_GRUPO_PARADO, FRASE_SEXTOU,
  escolherVideosTikTok, deveEntrarNaConversa
} from '../features/kyaraInteracao.js';
import { deveConversar, lembrarMensagem, contextoDoGrupo } from '../features/kyaraConversa.js';
import {
  REGRAS_DESAFIO, criarDesafio, respostaCerta, normalizarResposta, sortearJogadores, ehImortal,
  lancarDesafioDoGrupo, handleDesafioMortalMensagem, handleComandoDesafioMortal, jogoEmAndamento
} from '../features/kyaraDesafioMortal.js';
import { seApresentou, oQueFalta, temIdade, palavrasDeNomeECidade } from '../features/kyaraApresentacao.js';

const brasilia = (dia, h, m = 0) => Date.parse(`2026-12-${dia}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00-03:00`);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

test('sexta-feira manda o "Sextou" no lugar do bom dia', () => {
  assert.equal(diaDaSemanaBrasil(brasilia(25, 8)), 5); // 25/12/2026 é sexta
  assert.deepEqual(tarefasPendentes({}, brasilia(25, 8)), ['sextou']);
  assert.deepEqual(tarefasPendentes({ dia: '2026-12-25', feitas: ['sextou'] }, brasilia(25, 9)), []);
  assert.deepEqual(tarefasPendentes({}, brasilia(24, 8)), ['bomDia']); // quinta
  assert.equal(FRASE_SEXTOU, 'Sextou, membros! Vamos tomar uma hoje? Fiquem bem, tenham um bom dia, gente!');
});

test('o desafio mortal é lançado uma vez por dia, às 20h', () => {
  assert.deepEqual(tarefasPendentes({}, brasilia(24, 19, 59)), ['video19']);
  assert.deepEqual(tarefasPendentes({}, brasilia(24, 20, 0)), ['desafio', 'video19']);
  assert.deepEqual(tarefasPendentes({ dia: '2026-12-24', feitas: ['desafio', 'video19'] }, brasilia(24, 21)), []);
  assert.deepEqual(tarefasPendentes({}, brasilia(24, 22, 0)), []);
});

test('o chamado de grupo parado não repete as últimas frases', () => {
  assert.ok(FRASES_GRUPO_PARADO.length >= 8);
  const usadas = [];
  for (let i = 0; i < 40; i += 1) {
    const idx = proximaFraseParado(usadas);
    assert.ok(!usadas.slice(-5).includes(idx), 'repetiu uma frase recente');
    usadas.push(idx);
  }
});

test('do TikTok só entram vídeos curtos e ainda não enviados, os mais vistos primeiro', () => {
  const lista = '7722622767736147207|33|8677\n7722499171600682248|213|275200\n7721370436667297076|75|68200\nlixo|10|5\n7721880712432913685|NA|9';
  assert.deepEqual(escolherVideosTikTok(lista).map((v) => v.id), ['7721370436667297076', '7722622767736147207']);
  assert.deepEqual(escolherVideosTikTok(lista, ['7721370436667297076']).map((v) => v.id), ['7722622767736147207']);
});

test('a Kyara não se mete quando a pessoa está respondendo outra pessoa', () => {
  const agora = Date.now();
  assert.equal(deveConversar({ texto: 'e você?', ultimaResposta: agora - 30_000, agora }), true);
  assert.equal(deveConversar({ texto: 'e você?', falouComOutro: true, ultimaResposta: agora - 30_000, agora }), false);
  assert.equal(deveConversar({ texto: 'kyara, e você?', falouComOutro: true }), true);
});

test('a Kyara lembra do assunto do grupo e só entra sozinha de vez em quando', () => {
  lembrarMensagem('g1@g.us', 'Ana', 'alguém viu o jogo ontem?');
  lembrarMensagem('g1@g.us', 'Beto', 'vi, que golaço');
  assert.equal(contextoDoGrupo('g1@g.us'), 'Ana: alguém viu o jogo ontem?\nBeto: vi, que golaço');
  assert.equal(deveEntrarNaConversa({ movimento: 2, sorteio: 0 }), false);
  assert.equal(deveEntrarNaConversa({ movimento: 8, sorteio: 0.01 }), true);
  assert.equal(deveEntrarNaConversa({ movimento: 8, sorteio: 0.01, ultimaEntrada: Date.now() - 60_000 }), false);
  assert.equal(deveEntrarNaConversa({ movimento: 8, sorteio: 0.9 }), false);
});

test('foto normal com nome, idade e cidade conclui a apresentação', () => {
  const legenda = 'Gabriel, 22 anos, Natal';
  const pessoa = { foto: true, idade: temIdade(legenda), palavras: palavrasDeNomeECidade(legenda) };
  assert.equal(seApresentou(pessoa), true);
  assert.deepEqual(oQueFalta(pessoa), []);
  assert.equal(seApresentou({ foto: true, idade: false, palavras: ['gabriel', 'natal'] }), false);
  assert.equal(seApresentou({ foto: false, idade: true, palavras: ['gabriel', 'natal'] }), false);
});

test('respostas do desafio: aceita sem acento e dentro de uma frase', () => {
  const d = { respostas: ['jupiter', 'júpiter'] };
  assert.equal(respostaCerta(d, 'Júpiter!'), true);
  assert.equal(respostaCerta(d, 'acho que é jupiter'), true);
  assert.equal(respostaCerta(d, 'saturno'), false);
  assert.equal(respostaCerta({ respostas: ['206'] }, '2060'), false);
  assert.equal(normalizarResposta('  ÁGUA,  viva! '), 'agua viva');
  for (let i = 0; i < 50; i += 1) {
    const desafio = criarDesafio();
    assert.ok(desafio.texto && desafio.respostas.length && desafio.gabarito);
    assert.equal(respostaCerta(desafio, desafio.respostas[0]), true);
  }
});

test('a Kyara não se sorteia; criador do grupo e dono do bot não são removidos', () => {
  const membros = [{ id: '1@lid' }, { id: '2@lid' }, { id: '99@lid' }];
  assert.ok(sortearJogadores(membros, ['99'], 5).every((p) => p.id !== '99@lid'));
  assert.equal(ehImortal({ id: '1@lid', admin: 'superadmin' }), true);
  assert.equal(ehImortal({ id: '5@lid', admin: 'admin' }, { idsDoDono: ['5'] }), true);
  assert.equal(ehImortal({ id: '7@lid', admin: 'admin' }, { idsDoDono: ['5'], idsDoBot: ['99'] }), false);
});

function grupoDeTeste() {
  const enviados = [];
  const removidos = [];
  const participantes = [
    { id: '99@lid', admin: 'admin' }, { id: '1@lid', admin: 'superadmin' },
    { id: '2@lid' }, { id: '3@lid', admin: 'admin' }, { id: '4@lid' }
  ];
  const sock = {
    user: { id: '99:1@s.whatsapp.net', lid: '99@lid' },
    groupMetadata: async () => ({ participants: participantes }),
    sendMessage: async (jid, msg) => { enviados.push(msg); },
    groupParticipantsUpdate: async (jid, quem, acao) => { removidos.push(...quem.map((q) => `${acao}:${q}`)); }
  };
  const falar = (grupo, quem, texto) => handleDesafioMortalMensagem({
    sock, info: { key: { participant: quem, id: `m${Math.random()}` }, message: { conversation: texto } },
    from: grupo, sender: quem, isGroup: true, body: texto
  });
  const textos = () => enviados.map((m) => m.text || '').join('\n');
  return { sock, enviados, removidos, falar, textos };
}

test('desafio do grupo: só joga quem digita "entrar"; quem sobra por último é removido', async () => {
  Object.assign(REGRAS_DESAFIO, { inscricaoMs: 150, respostaMs: 5000 });
  const grupo = 'jogo1@g.us';
  const { sock, enviados, removidos, falar, textos } = grupoDeTeste();

  assert.equal(await lancarDesafioDoGrupo(sock, grupo), true);
  assert.ok(enviados.some((m) => m.audio), 'manda o áudio de início');
  assert.match(textos(), /DESAFIO MORTAL/);
  await falar(grupo, '2@lid', 'entrar');
  await falar(grupo, '3@lid', 'Entrar');
  const original = Math.random;
  Math.random = () => 0.5; // faz a rodada ser uma conta, para o teste saber a resposta
  try { await esperar(400); } finally { Math.random = original; } // fecha as inscrições e manda a primeira pergunta
  assert.match(textos(), /Rodada 1/);

  // A resposta certa da rodada aparece no gabarito do jogo: quem acerta se salva.
  await falar(grupo, '4@lid', 'entrar'); // fora do prazo: não entra
  const pergunta = enviados.filter((m) => /Rodada 1/.test(m.text || '')).pop().text;
  const conta = /quanto é (\d+) × (\d+) \+ (\d+)/.exec(pergunta);
  const digitar = /digite exatamente\n\n(.+)\n/.exec(pergunta);
  const resposta = conta ? String(conta[1] * conta[2] + Number(conta[3])) : digitar ? digitar[1] : null;
  assert.ok(resposta, 'a rodada deveria ser uma conta');
  await falar(grupo, '2@lid', resposta);
  await esperar(50);
  assert.match(textos(), /@2 acertou/);
  assert.deepEqual(removidos, ['remove:3@lid']); // administrador comum também é removido
  assert.equal(jogoEmAndamento(grupo), false);
});

test('desafio sem jogadores suficientes é cancelado e ninguém é removido', async () => {
  Object.assign(REGRAS_DESAFIO, { inscricaoMs: 100 });
  const grupo = 'jogo2@g.us';
  const { sock, removidos, falar, textos } = grupoDeTeste();
  assert.equal(await lancarDesafioDoGrupo(sock, grupo), true);
  await falar(grupo, '2@lid', 'entrar');
  await esperar(300);
  assert.match(textos(), /cancelado/);
  assert.deepEqual(removidos, []);
  assert.equal(jogoEmAndamento(grupo), false);
});

test('duelo: /desafiomortal @pessoa só começa se a pessoa aceitar', async () => {
  Object.assign(REGRAS_DESAFIO, { aceiteMs: 5000, respostaMs: 100, maxSemResposta: 1 });
  const grupo = 'jogo3@g.us';
  const { sock, removidos, falar, textos } = grupoDeTeste();
  const respostas = [];
  const comando = (quem, alvo, q = '') => handleComandoDesafioMortal({
    sock, from: grupo, sender: quem, q, isGroup: true, isGroupAdmin: false, isOwner: false, reply: (t) => respostas.push(t),
    info: { key: { participant: quem }, message: { extendedTextMessage: { text: '/desafiomortal', contextInfo: { mentionedJid: alvo ? [alvo] : [] } } } }
  });

  await comando('2@lid', '99@lid');
  assert.match(respostas.pop(), /juíza/);
  await comando('2@lid', '2@lid');
  assert.match(respostas.pop(), /não pode se desafiar/);

  await comando('2@lid', '4@lid');
  assert.match(textos(), /DUELO/);
  await falar(grupo, '3@lid', 'aceito'); // outra pessoa não aceita pelo desafiado
  assert.doesNotMatch(textos(), /Rodada 1/);
  await falar(grupo, '4@lid', 'recuso');
  assert.match(textos(), /fugiu do duelo/);
  assert.deepEqual(removidos, []);

  await comando('2@lid', '4@lid');
  await falar(grupo, '4@lid', 'aceito');
  assert.match(textos(), /Rodada 1/);
  await esperar(400); // ninguém responde: decide no sorteio entre os dois
  assert.equal(removidos.length, 1);
  assert.ok(['remove:2@lid', 'remove:4@lid'].includes(removidos[0]));
});

test('quem perde mas é o criador do grupo não é removido', async () => {
  Object.assign(REGRAS_DESAFIO, { aceiteMs: 5000, respostaMs: 80, maxSemResposta: 1 });
  const grupo = 'jogo4@g.us';
  const { sock, removidos, falar, textos } = grupoDeTeste();
  const original = Math.random;
  await handleComandoDesafioMortal({
    sock, from: grupo, sender: '2@lid', q: '', isGroup: true, reply: () => {},
    info: { key: { participant: '2@lid' }, message: { extendedTextMessage: { text: 'x', contextInfo: { mentionedJid: ['1@lid'] } } } }
  });
  await falar(grupo, '1@lid', 'aceito');
  Math.random = () => 0.99; // a roleta cai no segundo jogador (o criador do grupo)
  try { await esperar(300); } finally { Math.random = original; }
  assert.match(textos(), /imortal/);
  assert.deepEqual(removidos, []);
});

/* ───────────── Figurinha com áudio e Muse ───────────── */
import { ehComandoFigAudio, escolherMidias, limiteDeSom } from '../features/kyaraFigAudio.js';
import { montarConfigIA, MUSE_URL, MUSE_MODELO } from '../features/kyaraConversa.js';

test('figurinha com áudio: acha o que vira figurinha e de onde vem o som', () => {
  assert.equal(ehComandoFigAudio('figaudio'), true);
  assert.equal(ehComandoFigAudio('sticker'), false);
  // Respondendo a um vídeo: o som é o do próprio vídeo.
  const video = escolherMidias({ extendedTextMessage: { text: '/figaudio', contextInfo: { quotedMessage: { videoMessage: {} } } } });
  assert.deepEqual([video.visual.tipo, video.audio.tipo], ['video', 'video']);
  // Foto com o comando na legenda, respondendo a um áudio.
  const foto = escolherMidias({ imageMessage: { caption: '/figaudio', contextInfo: { quotedMessage: { audioMessage: {} } } } });
  assert.deepEqual([foto.visual.tipo, foto.audio.tipo], ['image', 'audio']);
  // Só a foto: falta o áudio, que a pessoa manda depois.
  const soFoto = escolherMidias({ imageMessage: { caption: '/figaudio' } });
  assert.equal(soFoto.visual.tipo, 'image');
  assert.equal(soFoto.audio, null);
  assert.equal(escolherMidias({ conversation: '/figaudio' }).visual, null);
  // Limites do WhatsApp: 10 segundos na figurinha parada e 5 na animada.
  assert.equal(limiteDeSom(false), 10);
  assert.equal(limiteDeSom(true), 5);
});

test('com a chave do Muse, a conversa usa o Muse sozinha', () => {
  assert.deepEqual(montarConfigIA({ apiKey: 'LLM_123_abc' }), { apiKey: 'LLM_123_abc', baseUrl: MUSE_URL, model: MUSE_MODELO, ehMuse: true });
  assert.equal(montarConfigIA({ apiKey: '', baseUrl: MUSE_URL, model: MUSE_MODELO }).apiKey, ''); // sem chave: usa a IA gratuita
  assert.equal(montarConfigIA({}, { MODEL_API_KEY: 'LLM_9_x' }).ehMuse, true);
  const groq = montarConfigIA({ apiKey: 'gsk_abc' });
  assert.equal(groq.baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(groq.ehMuse, false);
});
