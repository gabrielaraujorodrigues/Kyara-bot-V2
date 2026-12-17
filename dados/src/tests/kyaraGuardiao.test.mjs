// Rode com: node --test dados/src/tests/kyaraGuardiao.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { detectarInsulto, ehNudez, analisarMidia, extrairMidia } from '../features/kyaraGuardiao.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('insultos citados pelo dono disparam o aviso de briga', () => {
  for (const frase of ['sua puta', 'ARROMBADO', 'você merece morrer', 'não sabe nem brincar', 'seu arrombadooo!!']) {
    assert.ok(detectarInsulto(frase), frase);
  }
});

test('outros insultos também disparam', () => {
  for (const frase of ['vai tomar no cu', 'cala a boca idiota', 'seu burro', 'vc é um lixo', 'f1lho da put4']) {
    assert.ok(detectarInsulto(frase), frase);
  }
});

test('conversa normal não dispara', () => {
  for (const frase of ['bom dia grupo', 'vou jogar o lixo fora', 'comprei uma vaca', 'computador novo', 'vamos brincar hoje?', 'que disputa boa']) {
    assert.equal(detectarInsulto(frase), null, frase);
  }
});

test('palavra ambígua só conta quando é dirigida a alguém', () => {
  assert.equal(detectarInsulto('que burro esse jogo'.replace('esse ', '')), null);
  assert.ok(detectarInsulto('burro', true));
});

test('limites de nudez', () => {
  assert.equal(ehNudez({ porn: 0.9, hentai: 0 }), true);
  assert.equal(ehNudez({ porn: 0.1, hentai: 0.8 }), true);
  assert.equal(ehNudez({ porn: 0.45, hentai: 0.45 }), true);
  assert.equal(ehNudez({ porn: 0.2, hentai: 0.1, sexy: 0.6, neutral: 0.1 }), false);
  assert.equal(ehNudez({ neutral: 0.99 }), false);
});

test('reconhece foto, figurinha e visualização única', () => {
  assert.equal(extrairMidia({ imageMessage: {} }).tipo, 'image');
  assert.equal(extrairMidia({ stickerMessage: {} }).tipo, 'sticker');
  const visu = extrairMidia({ viewOnceMessageV2: { message: { imageMessage: {} } } });
  assert.equal(visu.tipo, 'image');
  assert.equal(visu.visuUnica, true);
  assert.equal(extrairMidia({ imageMessage: { viewOnce: true } }).visuUnica, true);
  assert.equal(extrairMidia({ conversation: 'oi' }), null);
});

test('imagem normal (capa do menu) não é marcada como nudez', async () => {
  const foto = fs.readFileSync(path.resolve(__dirname, '..', '..', 'midias', 'menu.jpg'));
  const resultado = await analisarMidia(foto, 'image');
  assert.equal(resultado.nudez, false);
});

/* ───────────── Briga de verdade ───────────── */
import { ehAtaque, avaliarBriga, deveRemoverPorBriga, REGRAS_BRIGA } from '../features/kyaraGuardiao.js';

const A = '5511111111111@s.whatsapp.net';
const B = '5522222222222@s.whatsapp.net';
const T0 = Date.parse('2026-12-16T15:00:00Z');
const MIN = 60 * 1000;

test('palavrão solto, sem ser para ninguém, não é ataque', () => {
  assert.equal(ehAtaque('que jogo arrombado', false), null);
  assert.ok(ehAtaque('arrombado', true));
  assert.ok(ehAtaque('seu arrombado', false));
  assert.equal(ehAtaque('bom dia pessoal', true), null);
});

test('um único insulto não é briga', () => {
  const r = avaliarBriga([{ de: A, para: [B], quando: T0, ameaca: false }], T0);
  assert.equal(r.briga, false);
});

test('troca de insultos entre duas pessoas é briga', () => {
  const r = avaliarBriga([
    { de: A, para: [B], quando: T0, ameaca: false },
    { de: B, para: [A], quando: T0 + MIN, ameaca: false }
  ], T0 + MIN);
  assert.equal(r.briga, true);
  assert.deepEqual(r.envolvidos.sort(), [A, B].sort());
});

test('insultos antigos (mais de 5 minutos) não contam', () => {
  const r = avaliarBriga([
    { de: A, para: [B], quando: T0, ameaca: false },
    { de: B, para: [A], quando: T0 + 6 * MIN, ameaca: false }
  ], T0 + 6 * MIN);
  assert.equal(r.briga, false);
});

test('mesma pessoa atacando 3 vezes é briga; 2 vezes ainda não', () => {
  const duas = [0, 1].map((i) => ({ de: A, para: [B], quando: T0 + i * MIN, ameaca: false }));
  assert.equal(avaliarBriga(duas, T0 + MIN).briga, false);
  const tres = [...duas, { de: A, para: [B], quando: T0 + 2 * MIN, ameaca: false }];
  assert.equal(avaliarBriga(tres, T0 + 2 * MIN).briga, true);
});

test('ameaça direta já conta como briga', () => {
  const ataque = ehAtaque('vou te matar', true);
  assert.equal(ataque.ameaca, true);
  assert.equal(avaliarBriga([{ de: A, para: [B], quando: T0, ameaca: true }], T0).briga, true);
});

test('quem continua depois do aviso é removido; depois de 15 minutos não', () => {
  assert.equal(deveRemoverPorBriga(T0, T0 + 2 * MIN), true);
  assert.equal(deveRemoverPorBriga(T0, T0 + REGRAS_BRIGA.avisoValeMs + MIN), false);
  assert.equal(deveRemoverPorBriga(undefined, T0), false);
});
