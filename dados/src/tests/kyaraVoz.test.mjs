// Rode com: node --test dados/src/tests/kyaraVoz.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { prepararTextoParaVoz, tipoDeRisada } from '../funcs/tts/preparar-texto.js';

const falar = prepararTextoParaVoz;

test('risada no meio da frase vira pausa', () => {
  assert.equal(falar('eu kkkk não sei'), 'eu, não sei.');
  assert.equal(falar('olha isso kkkkk hahaha, sério'), 'olha isso, sério.');
});

test('risada no fim, no começo ou sozinha vira interjeição curta', () => {
  assert.equal(falar('que isso kkkkk'), 'que isso, haha.');
  assert.equal(falar('kkkk que isso mano'), 'haha, que isso mano.');
  assert.equal(falar('rsrs boa'), 'hehe, boa.');
  assert.equal(falar('haha'), 'haha.');
  assert.equal(falar('kkkkkkkkkkkk'), 'ai ai, haha.');
  assert.equal(falar('Oi kkk. Tudo bem?'), 'Oi, haha. Tudo bem?');
});

test('a voz nunca recebe letras repetidas para soletrar', () => {
  for (const frase of ['kkkkkkkkkkkkkkkk', 'hahahahahahahaha amei', 'rsrsrsrs', 'huehuehuehue', 'asuhasuhasuh', 'ksksksksks para', 'oiiiiiii amoooor, nãooooo']) {
    const pronto = falar(frase);
    assert.doesNotMatch(pronto, /(\p{L})\1{2,}/u, pronto);
    assert.doesNotMatch(pronto, /k{2,}|rsrs|(ha){3,}|hue|ksk/i, pronto);
  }
  assert.equal(falar('oiiiii amoooor, nãooooo!!!'), 'oi amor, não!');
});

test('palavras e nomes parecidos com risada ficam como estão', () => {
  assert.equal(falar('Kaká e Kika moram no RS, já já eu volto'), 'Kaká e Kika moram no RS, já já eu volto.');
  for (const palavra of ['ok', 'RS', 'Kaká', 'Kika', 'jaja', 'aha', 'casa', 'ha']) assert.equal(tipoDeRisada(palavra), null, palavra);
});

test('emojis, enfeites, links e marcações saem do texto', () => {
  assert.equal(falar('Oi gente 😂😂🔥 tudo bem? 👋🏽'), 'Oi gente tudo bem?');
  assert.equal(falar('*Oi* _gente_ ~tchau~ https://exemplo.com/a?b=1'), 'Oi gente tchau.');
  assert.equal(falar('╭━━ MENU ━━╮ ┃ ➤ oi'), 'MENU oi.');
  assert.equal(falar('🇧🇷 1️⃣ Brasil!'), 'Brasil!');
  assert.equal(falar('@5511999999999 vem cá :) <3'), 'vem cá.');
  assert.doesNotMatch(falar('a 😀 b ❤️ c ✨ d 👨‍👩‍👧 e'), /[^\p{L}\p{N}\s.,!?]/u);
});

test('mensagem sem nada para falar devolve vazio', () => {
  assert.equal(falar('😂😂😂'), '');
  assert.equal(falar('*** ~~~ ━━━'), '');
  assert.equal(falar(''), '');
  assert.equal(falar(null), '');
});

test('símbolos com leitura e abreviações viram palavras', () => {
  assert.equal(falar('R$ 10,50 com 50% de desconto'), '10 reais e 50 centavos com 50 por cento de desconto.');
  assert.equal(falar('mds q doideira... tb acho'), 'meu Deus que doideira... também acho.');
  assert.equal(falar('vc ganhou 10 XP'), 'você ganhou 10 XP.');
});

test('frase normal não muda, só ganha ponto final', () => {
  assert.equal(falar('Bom dia, pessoal! Como vocês estão?'), 'Bom dia, pessoal! Como vocês estão?');
  assert.equal(falar('Tô aqui'), 'Tô aqui.');
  assert.equal(falar('Sério???!!!'), 'Sério?');
});
