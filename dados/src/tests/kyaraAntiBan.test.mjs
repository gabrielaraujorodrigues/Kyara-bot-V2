// Rode com: node --test dados/src/tests/kyaraAntiBan.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarAgenda, normalizarConfig, instalarAntiBan } from '../core/antiBan/index.js';

const cfg = (extra = {}) => () =>
  normalizarConfig({
    intervaloGlobalMs: [500, 500],
    intervaloPorChatMs: [2000, 2000],
    maxPorMinuto: 30,
    maxPorMinutoPorChat: 12,
    ...extra
  });

test('respostas instantâneas no mesmo chat são espaçadas', () => {
  const agenda = criarAgenda({ obterConfig: cfg(), aleatorio: () => 0 });
  const esperas = [0, 1, 2].map(() => agenda.reservar('a@g.us', { agora: 1000 }));
  assert.deepEqual(esperas, [0, 2000, 4000]);
});

test('chats diferentes respeitam o intervalo geral', () => {
  const agenda = criarAgenda({ obterConfig: cfg(), aleatorio: () => 0 });
  assert.equal(agenda.reservar('a@g.us', { agora: 1000 }), 0);
  assert.equal(agenda.reservar('b@g.us', { agora: 1000 }), 500);
  assert.equal(agenda.reservar('c@g.us', { agora: 1000 }), 1000);
});

test('nunca passa do teto de mensagens por minuto', () => {
  const agenda = criarAgenda({
    obterConfig: cfg({ intervaloGlobalMs: [0, 0], intervaloPorChatMs: [0, 0], maxPorMinuto: 30, maxPorMinutoPorChat: 1000 }),
    aleatorio: () => 0
  });
  const horarios = [];
  for (let i = 0; i < 100; i++) horarios.push(agenda.reservar(`chat${i}@g.us`, { agora: 0 }));
  for (const inicio of horarios) {
    const naJanela = horarios.filter((h) => h >= inicio && h < inicio + 60_000).length;
    assert.ok(naJanela <= 30, `janela com ${naJanela} envios`);
  }
});

test('nunca passa do teto por minuto em um mesmo chat', () => {
  const agenda = criarAgenda({
    obterConfig: cfg({ intervaloGlobalMs: [0, 0], intervaloPorChatMs: [0, 0], maxPorMinuto: 1000, maxPorMinutoPorChat: 12 }),
    aleatorio: () => 0
  });
  const horarios = [];
  for (let i = 0; i < 40; i++) horarios.push(agenda.reservar('a@g.us', { agora: 0 }));
  for (const inicio of horarios) {
    assert.ok(horarios.filter((h) => h >= inicio && h < inicio + 60_000).length <= 12);
  }
});

test('desativado não segura nenhum envio', () => {
  const agenda = criarAgenda({ obterConfig: cfg({ ativado: false }), aleatorio: () => 0 });
  assert.equal(agenda.reservar('a@g.us', { agora: 1 }), 0);
  assert.equal(agenda.reservar('a@g.us', { agora: 1 }), 0);
});

test('valores inválidos no arquivo caem no padrão seguro', () => {
  const c = normalizarConfig({ intervaloGlobalMs: 'x', maxPorMinuto: -5, intervaloPorChatMs: [3000, 10] });
  assert.deepEqual(c.intervaloGlobalMs, [350, 900]);
  assert.equal(c.maxPorMinuto, 30);
  assert.ok(c.intervaloPorChatMs[1] >= c.intervaloPorChatMs[0]);
});

test('socket protegido atrasa o segundo envio e não espera duas vezes no relay', async () => {
  const saidas = [];
  const sock = {
    async relayMessage(jid) { saidas.push({ jid, t: Date.now() }); return 'id'; },
    async sendMessage(jid, c, o) { return this.relayMessage(jid, c, o); },
    async sendPresenceUpdate() {}
  };
  instalarAntiBan(sock, 'teste-' + Date.now());
  const inicio = Date.now();
  await Promise.all([
    sock.sendMessage('x@g.us', { text: 'oi' }),
    sock.sendMessage('x@g.us', { text: 'tudo bem' })
  ]);
  assert.equal(saidas.length, 2);
  const intervalo = saidas[1].t - saidas[0].t;
  assert.ok(intervalo >= 1150, `intervalo real ${intervalo}ms`);
  assert.ok(Date.now() - inicio < 3500, 'não deve esperar em dobro');
});
