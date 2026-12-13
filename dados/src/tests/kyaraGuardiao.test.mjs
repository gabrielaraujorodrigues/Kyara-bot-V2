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
