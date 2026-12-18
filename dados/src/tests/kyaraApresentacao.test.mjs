// Rode com: node --test dados/src/tests/kyaraApresentacao.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  temFoto, temIdade, seApresentou, conferirApresentacoes, idsDoParticipante, PRAZO_APRESENTACAO_MS,
  palavrasDeNomeECidade, temNomeECidade, oQueFalta, visuUnicaFechadaDoNo, textoDaMensagem, ehVisuUnica, VISU_UNICA_FECHADA
} from '../features/kyaraApresentacao.js';
import { decidirTipoFoto } from '../features/kyaraVisao.js';

test('o prazo para se apresentar é de 10 minutos', () => {
  assert.equal(PRAZO_APRESENTACAO_MS, 10 * 60 * 1000);
});

test('reconhece foto normal e em visualização única', () => {
  assert.equal(temFoto({ imageMessage: {} }), true);
  assert.equal(temFoto({ viewOnceMessageV2: { message: { imageMessage: {} } } }), true);
  assert.equal(temFoto({ conversation: 'oi' }), false);
});

test('lê a legenda da foto em visualização única', () => {
  const msg = { viewOnceMessageV2: { message: { imageMessage: { caption: 'Ana, 22, Recife' } } } };
  assert.equal(textoDaMensagem(msg), 'Ana, 22, Recife');
});

test('reconhece a idade no texto', () => {
  assert.equal(temIdade('Tenho 22 anos, sou de Recife'), true);
  assert.equal(temIdade('19, SP'), true);
  assert.equal(temIdade('oi gente'), false);
  assert.equal(temIdade('5'), false);
});

test('reconhece nome e cidade na legenda', () => {
  assert.equal(temNomeECidade(palavrasDeNomeECidade('Ana, 22 anos, Recife')), true);
  assert.equal(temNomeECidade(palavrasDeNomeECidade('Meu nome é João, tenho 19, moro em São Paulo')), true);
  assert.equal(temNomeECidade(palavrasDeNomeECidade('tenho 22 anos')), false);
  assert.equal(temNomeECidade(palavrasDeNomeECidade('22 Recife')), false);
});

test('só conta como apresentado com foto, idade, nome e cidade', () => {
  const completo = { foto: true, idade: true, palavras: ['ana', 'recife'] };
  assert.equal(seApresentou(completo), true);
  assert.equal(seApresentou({ ...completo, foto: false }), false);
  assert.equal(seApresentou({ ...completo, idade: false }), false);
  assert.equal(seApresentou({ ...completo, palavras: [] }), false);
  assert.deepEqual(oQueFalta({ foto: true, idade: false, palavras: [] }), ['nome e cidade', 'idade']);
});

test('foto de pessoa fica; anime, desenho e outras coisas não valem', () => {
  assert.equal(decidirTipoFoto({ notas: { neutral: 0.98, drawing: 0.01 }, pessoa: 0.9 }), 'humano');
  assert.equal(decidirTipoFoto({ notas: { drawing: 0.86, hentai: 0.14 }, pessoa: 0 }), 'desenho');
  // Anime em que o detector "vê" uma pessoa continua sendo desenho.
  assert.equal(decidirTipoFoto({ notas: { drawing: 0.73, hentai: 0.02 }, pessoa: 0.87 }), 'desenho');
  assert.equal(decidirTipoFoto({ notas: { neutral: 0.99 }, pessoa: 0 }), 'outro');
});

test('percebe a foto em visualização única que o WhatsApp não entrega ao bot', () => {
  const node = {
    tag: 'message',
    attrs: { from: '1203630@g.us', participant: '99887766@lid', participant_pn: '5511999999999@s.whatsapp.net', id: 'ABC' },
    content: [{ tag: 'unavailable', attrs: { type: 'view_once' } }]
  };
  assert.deepEqual(visuUnicaFechadaDoNo(node), { grupo: '1203630@g.us', ids: ['99887766', '5511999999999'], id: 'ABC' });
  assert.equal(visuUnicaFechadaDoNo({ ...node, content: [{ tag: 'enc', attrs: {} }] }), null);
  assert.equal(visuUnicaFechadaDoNo({ ...node, attrs: { ...node.attrs, from: '5511@s.whatsapp.net' } }), null);
});

test('no fim do prazo sai quem não se apresentou e fica quem se apresentou', () => {
  const agora = 1_000_000;
  const pendentes = [
    { jid: 'a', ids: ['1'], foto: true, idade: true, palavras: ['ana', 'recife'], limite: agora - 1 },
    { jid: 'b', ids: ['2'], foto: false, idade: false, palavras: [], limite: agora - 1 },
    { jid: 'c', ids: ['3'], foto: false, idade: false, palavras: [], limite: agora + 60000 }
  ];
  const r = conferirApresentacoes(pendentes, agora);
  assert.deepEqual(r.ficam.map((p) => p.jid), ['a']);
  assert.deepEqual(r.saem.map((p) => p.jid), ['b']);
  assert.deepEqual(r.aguardando.map((p) => p.jid), ['c']);
});

test('junta telefone e LID da mesma pessoa', () => {
  assert.deepEqual(
    idsDoParticipante({ id: '123456@lid', phoneNumber: '5511999999999@s.whatsapp.net' }).sort(),
    ['123456', '5511999999999']
  );
  assert.deepEqual(idsDoParticipante('5511999999999:3@s.whatsapp.net'), ['5511999999999']);
});

test('foto em visualização única já basta: não precisa escrever nada', () => {
  assert.equal(VISU_UNICA_FECHADA, 'aceitar');
  assert.equal(seApresentou({ foto: true, visuUnica: true }), true);
  assert.deepEqual(oQueFalta({ foto: true, visuUnica: true }), []);
  // Foto normal continua precisando de nome, idade e cidade.
  assert.equal(seApresentou({ foto: true }), false);
});

test('sabe quando a foto veio em visualização única', () => {
  assert.equal(ehVisuUnica({ viewOnceMessageV2: { message: { imageMessage: {} } } }), true);
  assert.equal(ehVisuUnica({ ephemeralMessage: { message: { viewOnceMessage: { message: { imageMessage: {} } } } } }), true);
  assert.equal(ehVisuUnica({ imageMessage: { viewOnce: true } }), true);
  assert.equal(ehVisuUnica({ imageMessage: {} }), false);
  assert.equal(ehVisuUnica({ conversation: 'oi' }), false);
});
