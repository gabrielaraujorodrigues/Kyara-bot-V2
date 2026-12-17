// Rode com: node --test dados/src/tests/kyaraApresentacao.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  temFoto, temIdade, seApresentou, conferirApresentacoes, idsDoParticipante, PRAZO_APRESENTACAO_MS
} from '../features/kyaraApresentacao.js';

test('o prazo para se apresentar é de 10 minutos', () => {
  assert.equal(PRAZO_APRESENTACAO_MS, 10 * 60 * 1000);
});

test('reconhece foto normal e em visualização única', () => {
  assert.equal(temFoto({ imageMessage: {} }), true);
  assert.equal(temFoto({ viewOnceMessageV2: { message: { imageMessage: {} } } }), true);
  assert.equal(temFoto({ conversation: 'oi' }), false);
});

test('reconhece a idade no texto', () => {
  assert.equal(temIdade('Tenho 22 anos, sou de Recife'), true);
  assert.equal(temIdade('19, SP'), true);
  assert.equal(temIdade('oi gente'), false);
  assert.equal(temIdade('5'), false);
});

test('só conta como apresentado com foto e idade', () => {
  assert.equal(seApresentou({ foto: true, idade: true }), true);
  assert.equal(seApresentou({ foto: true, idade: false }), false);
  assert.equal(seApresentou({ foto: false, idade: true }), false);
});

test('no fim do prazo sai quem não se apresentou e fica quem se apresentou', () => {
  const agora = 1_000_000;
  const pendentes = [
    { jid: 'a', ids: ['1'], foto: true, idade: true, limite: agora - 1 },
    { jid: 'b', ids: ['2'], foto: false, idade: false, limite: agora - 1 },
    { jid: 'c', ids: ['3'], foto: false, idade: false, limite: agora + 60000 }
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
