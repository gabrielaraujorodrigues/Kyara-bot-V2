// Rode com: node --test dados/src/tests/kyaraFormato.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { escolherFormato, pediuAudio, pediuTexto, precisaSerLida, limparParaTexto, conversar, REGRAS_FORMATO } from '../features/kyaraConversa.js';

const normal = 'Ah, relaxa, isso aí acontece com todo mundo no começo.';
const longa = 'Olha, eu já vi isso acontecer um monte de vez aqui no grupo, o melhor é conversar no privado primeiro e só depois trazer pra cá, senão vira bagunça.';

test('quem pede áudio recebe áudio; quem pede texto ou não pode ouvir recebe texto', () => {
  assert.equal(pediuAudio('kyara manda um áudio aí'), true);
  assert.equal(pediuAudio('fala por voz'), true);
  assert.equal(pediuTexto('não posso ouvir agora'), true);
  assert.equal(pediuTexto('escreve aí pfv'), true);
  assert.equal(pediuAudio('não manda áudio não'), false);
  assert.equal(escolherFormato({ pergunta: 'manda um áudio', resposta: normal, sorteio: 0.99 }), 'audio');
  assert.equal(escolherFormato({ pergunta: 'não posso ouvir, escreve', resposta: longa, sorteio: 0 }), 'texto');
  assert.equal(escolherFormato({ pergunta: 'e aí?', resposta: longa, prefereTexto: true, sorteio: 0 }), 'texto');
});

test('link, comando, número e resposta só de emoji sempre vão por escrito', () => {
  assert.equal(precisaSerLida('usa o /play que funciona'), true);
  assert.equal(precisaSerLida('entra em https://site.com/regras'), true);
  assert.equal(precisaSerLida('a reunião é 19:30'), true);
  assert.equal(precisaSerLida(normal), false);
  assert.equal(escolherFormato({ pergunta: 'manda áudio', resposta: 'Manda /menu que aparece tudo, é rapidinho mesmo.', sorteio: 0 }), 'texto');
  assert.equal(escolherFormato({ resposta: '😂😂😂', sorteio: 0 }), 'texto');
});

test('resposta curtinha vai por texto', () => {
  assert.equal(escolherFormato({ resposta: 'Tô bem, e vc?', sorteio: 0 }), 'texto');
});

test('resposta comum: maioria por texto, parte por áudio; resposta longa e desabafo puxam para áudio', () => {
  assert.equal(escolherFormato({ resposta: normal, sorteio: REGRAS_FORMATO.chanceBase - 0.01 }), 'audio');
  assert.equal(escolherFormato({ resposta: normal, sorteio: REGRAS_FORMATO.chanceBase + 0.01 }), 'texto');
  assert.equal(escolherFormato({ resposta: longa, sorteio: 0.5 }), 'audio');
  assert.equal(escolherFormato({ pergunta: 'tô muito triste hoje', resposta: normal, sorteio: 0.65 }), 'audio');
});

test('nunca três áudios seguidos; depois de vários textos o áudio fica mais provável', () => {
  assert.equal(escolherFormato({ resposta: longa, ultimosFormatos: ['texto', 'audio', 'audio'], sorteio: 0 }), 'texto');
  assert.equal(escolherFormato({ resposta: normal, ultimosFormatos: ['texto', 'texto', 'texto', 'texto'], sorteio: 0.5 }), 'audio');
  assert.equal(escolherFormato({ resposta: normal, ultimosFormatos: ['audio', 'texto', 'texto'], sorteio: 0.5 }), 'texto');
});

test('texto escrito mantém emoji e link, e perde enfeite de IA', () => {
  assert.equal(limparParaTexto('Kyara: **Oi** gente 😄 olha https://a.com'), 'Oi gente 😄 olha https://a.com');
  assert.equal(limparParaTexto('<think>pensando</think>"tá bom"'), 'tá bom');
});

test('conversa: se a voz falhar, a resposta sai por escrito', async () => {
  const enviados = [];
  const sock = { sendMessage: async (_g, conteudo) => { enviados.push(conteudo); }, sendPresenceUpdate: async () => {} };
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('sem internet'); };
  try {
    const formato = await conversar({
      sock, info: {}, grupo: 'g-teste@g.us', pessoa: 'p1', texto: 'kyara manda um áudio, tudo bem?', nome: 'Ana',
      gerarVoz: async () => { throw new Error('voz fora do ar'); }
    });
    assert.equal(formato, 'texto');
    assert.equal(enviados.length, 1);
    assert.ok(enviados[0].text);
  } finally { globalThis.fetch = original; }
});
