// Rode com: node --test dados/src/tests/kyaraInteracao.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { deveChamarGrupo, temLinkDeGrupo, ehEnquete, fraseDesrespeito, REGRAS_PARADO } from '../features/kyaraInteracao.js';

const H = 60 * 60 * 1000;
// 14h em Brasília
const agora = Date.parse('2026-12-13T17:00:00Z');

test('grupo parado há mais de 2h é chamado', () => {
  assert.equal(deveChamarGrupo({ ultimaMsg: agora - 3 * H, chamados: [] }, agora), true);
});
test('grupo com conversa recente não é chamado', () => {
  assert.equal(deveChamarGrupo({ ultimaMsg: agora - 30 * 60 * 1000, chamados: [] }, agora), false);
});
test('no máximo 2 chamados por dia', () => {
  const g = { ultimaMsg: agora - 3 * H, chamados: [agora - 10 * H + 5 * H, agora - 5 * H] };
  g.ultimaMsg = agora - 2.5 * H;
  assert.equal(deveChamarGrupo({ ...g, chamados: [agora - 6 * H, agora - 5 * H] }, agora), false);
});
test('respeita intervalo de 4h entre chamados', () => {
  assert.equal(deveChamarGrupo({ ultimaMsg: agora - 2.5 * H, chamados: [agora - 3 * H] }, agora), false);
});
test('não chama de madrugada', () => {
  const madrugada = Date.parse('2026-12-13T06:00:00Z'); // 3h em Brasília
  assert.equal(deveChamarGrupo({ ultimaMsg: madrugada - 5 * H, chamados: [] }, madrugada, REGRAS_PARADO), false);
});

test('detecta link de grupo em enquete, até escondido', () => {
  const poll = { pollCreationMessageV3: { name: 'Vote', options: [{ optionName: 'chat.whatsapp.com/AbCdEfGhIjKlMn' }] } };
  assert.ok(ehEnquete(poll) && temLinkDeGrupo(poll));
  const invisivel = { pollCreationMessage: { name: 'https://chat\u200B.whatsapp\u200B.com/ABCDEFGHIJ12', options: [] } };
  assert.ok(temLinkDeGrupo(invisivel));
  assert.equal(temLinkDeGrupo({ pollCreationMessage: { name: 'Pizza ou lanche?', options: [] } }), false);
});

test('frase de desrespeito usa nome ou "usuário"', () => {
  assert.match(fraseDesrespeito('Maria Souza'), /^Maria, .*sua lixo\. Calada!$/);
  assert.match(fraseDesrespeito('João'), /^Joao, .*seu lixo\. Calado!$/);
  assert.match(fraseDesrespeito(''), /^Usuário,/);
  assert.match(fraseDesrespeito('🔥🔥'), /^Usuário,/);
});
