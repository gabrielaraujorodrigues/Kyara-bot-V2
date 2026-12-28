// Rode com: node --test dados/src/tests/kyaraNovidades.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { motivoDeSpam } from '../features/kyaraAntiSpam.js';
import { tarefasPendentes, dividirParaVoz } from '../features/kyaraInteracao.js';
import { deveConversar, limparParaFala, respostaPronta, CONVERSA_ATIVA_MS } from '../features/kyaraConversa.js';
import { planejarCorrida, ESPERA_MAXIMA_YOUTUBE_MS, PRAZO_AUDIO_MS } from '../features/kyaraPlayNovo.js';

/* ───────────── Anti-spam automático ───────────── */

test('qualquer link é barrado, até escondido com caractere invisível', () => {
  assert.equal(motivoDeSpam({ conversation: 'olha https://site.com/x' }), 'link');
  assert.equal(motivoDeSpam({ conversation: 'entra chat.whats\u200Bapp.com/AbCdEfGhIjKlMn' }), 'link');
  assert.equal(motivoDeSpam({ conversation: 'bit.ly/abc' }), 'link');
  assert.equal(motivoDeSpam({ groupInviteMessage: { groupName: 'x' } }), 'link');
});

test('link em enquete e em anúncio embutido é barrado', () => {
  assert.equal(motivoDeSpam({ pollCreationMessageV3: { name: 'Vote', options: [{ optionName: 'www.site.com' }] } }), 'link');
  assert.equal(motivoDeSpam({ extendedTextMessage: { text: 'veja', contextInfo: { externalAdReply: { sourceUrl: 'https://golpe.com' } } } }), 'link');
});

test('mensagem comum, foto e resposta a uma mensagem com link não são barradas', () => {
  assert.equal(motivoDeSpam({ conversation: 'oi gente tudo bem? kkk.. vou ali' }), null);
  assert.equal(motivoDeSpam({ imageMessage: { url: 'https://mmg.whatsapp.net/x', caption: 'minha foto' } }), null);
  assert.equal(motivoDeSpam({ extendedTextMessage: { text: 'concordo', contextInfo: { quotedMessage: { conversation: 'https://a.com' } } } }), null);
});

test('link de música em comando do bot é liberado; outros links em comando não', () => {
  assert.equal(motivoDeSpam({ conversation: '/play https://youtu.be/dQw4w9WgXcQ' }, { ehComando: true }), null);
  assert.equal(motivoDeSpam({ conversation: '/play https://golpe.xyz/a' }, { ehComando: true }), 'link');
});

test('anúncio de venda e golpe é barrado, inclusive em enquete', () => {
  assert.equal(motivoDeSpam({ conversation: 'Estou vendendo notas falsas' }), 'venda');
  assert.equal(motivoDeSpam({ conversation: 'vendo iphone 13 barato' }), 'venda');
  assert.equal(motivoDeSpam({ pollCreationMessage: { name: 'Vendendo contas, quem quer?', options: [{ optionName: 'eu' }] } }), 'venda');
  assert.equal(motivoDeSpam({ conversation: 'to vendo o jogo aqui' }), null);
  assert.equal(motivoDeSpam({ conversation: 'estou vendo que ninguém fala' }), null);
});

/* ───────────── Bom dia e vídeo do dia ───────────── */

const brasilia = (hora, minuto = 0) => Date.parse(`2026-12-17T${String(hora + 3).padStart(2, '0')}:${String(minuto).padStart(2, '0')}:00Z`);

test('bom dia sai às 8h, uma vez por dia', () => {
  assert.deepEqual(tarefasPendentes({}, brasilia(7, 59)), []);
  assert.deepEqual(tarefasPendentes({}, brasilia(8, 0)), ['bomDia']);
  assert.deepEqual(tarefasPendentes({ dia: '2026-12-17', feitas: ['bomDia'] }, brasilia(8, 5)), []);
  // No dia seguinte vale de novo.
  assert.deepEqual(tarefasPendentes({ dia: '2026-12-16', feitas: ['bomDia'] }, brasilia(8, 5)), ['bomDia']);
});

test('se o bot estava desligado às 8h, o bom dia ainda sai ao voltar (até antes das 11h)', () => {
  assert.deepEqual(tarefasPendentes({}, brasilia(10, 30)), ['bomDia']);
  assert.deepEqual(tarefasPendentes({}, brasilia(11, 0)), []);
});

test('vídeo sai duas vezes por dia, às 12h e às 19h', () => {
  assert.deepEqual(tarefasPendentes({}, brasilia(12, 0)), ['video12']);
  assert.deepEqual(tarefasPendentes({ dia: '2026-12-17', feitas: ['video12'] }, brasilia(13, 0)), []);
  assert.deepEqual(tarefasPendentes({ dia: '2026-12-17', feitas: ['video12'] }, brasilia(19, 10)), ['video19']);
  assert.deepEqual(tarefasPendentes({}, brasilia(16, 0)), []);
});

/* ───────────── Conversa por IA em áudio ───────────── */

test('a Kyara responde quando chamam por ela, marcam ou respondem a ela', () => {
  assert.equal(deveConversar({ texto: 'Oi, bot, tudo bem?' }), true);
  assert.equal(deveConversar({ texto: 'kyara, como você está?' }), true);
  assert.equal(deveConversar({ texto: 'e aí?', falouComBot: true }), true);
  assert.equal(deveConversar({ texto: 'bom dia grupo' }), false);
  assert.equal(deveConversar({ texto: 'esse robot é legal' }), false);
});

test('a conversa continua por 2 minutos sem precisar chamar de novo', () => {
  const agora = 10_000_000;
  assert.equal(CONVERSA_ATIVA_MS, 2 * 60 * 1000);
  assert.equal(deveConversar({ texto: 'e o que você gosta de fazer?', ultimaResposta: agora - 60_000, agora }), true);
  assert.equal(deveConversar({ texto: 'e o que você gosta de fazer?', ultimaResposta: agora - 3 * 60_000, agora }), false);
});

test('a resposta é preparada para virar áudio', () => {
  assert.equal(limparParaFala('Kyara: **Tô bem**, e você? 😄 https://x.com'), 'Tô bem, e você?');
  assert.ok(limparParaFala('a '.repeat(400)).length <= 221);
  assert.match(respostaPronta('Oi bot, você tá bem?'), /E você, como está\?|como você tá\?|E contigo\?/);
  // Não repete a frase pronta que acabou de dizer.
  for (let i = 0; i < 20; i += 1) assert.notEqual(respostaPronta('blá blá', '', 'Tô te ouvindo. Me conta mais.'), 'Tô te ouvindo. Me conta mais.');
});

test('texto longo é dividido em pedaços que a voz aceita', () => {
  const pedacos = dividirParaVoz('palavra '.repeat(80));
  assert.ok(pedacos.length > 1);
  assert.ok(pedacos.every((p) => p.length <= 190));
});

/* ───────────── Play mais rápido ───────────── */

test('os dois primeiros caminhos largam juntos e os outros a cada 3 segundos', () => {
  const plano = planejarCorrida(['yt-dlp', 'conversor', 'soundcloud']);
  assert.deepEqual(plano.map((p) => p.inicio), [0, 0, 3000]);
});

test('a música do SoundCloud espera o YouTube por no máximo 10 segundos', () => {
  assert.equal(ESPERA_MAXIMA_YOUTUBE_MS, 10000);
  assert.equal(planejarCorrida(['yt-dlp', 'soundcloud'])[1].reserva, true);
  // Se o SoundCloud foi o que funcionou por último, ele larga na frente e não espera.
  assert.equal(planejarCorrida(['soundcloud', 'yt-dlp'])[0].reserva, false);
});

test('o play responde em menos de um minuto, mesmo quando nada baixa', () => {
  assert.ok(PRAZO_AUDIO_MS < 60 * 1000);
});
