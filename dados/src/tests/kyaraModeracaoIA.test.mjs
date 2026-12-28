// Rode com: node --test dados/src/tests/kyaraModeracaoIA.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  suspeitasDaMensagem, lerVeredito, decidirAcao, avisosValidos, textoDoAviso, moderarComIA,
  limparEsperaDaModeracao, REGRAS_MODERACAO
} from '../features/kyaraModeracaoIA.js';

const infracao = (extra = {}) => ({ infracao: true, tipo: 'pv', brincadeira: false, gravidade: 'leve', motivo: '', aviso: '', ...extra });

test('conversa normal não levanta suspeita; PV, divulgação, link e golpe levantam', () => {
  assert.deepEqual(suspeitasDaMensagem('bom dia gente, alguém viu o jogo ontem?'), []);
  assert.deepEqual(suspeitasDaMensagem('oi linda, me chama no pv'), ['pv']);
  assert.deepEqual(suspeitasDaMensagem('passa seu número aí'), ['pv']);
  assert.deepEqual(suspeitasDaMensagem('entrem no meu grupo de figurinhas'), ['divulgacao']);
  assert.deepEqual(suspeitasDaMensagem('renda extra garantida, só hoje'), ['malicioso']);
  assert.deepEqual(suspeitasDaMensagem('olha isso', { temLink: true }), ['link']);
});

test('administrador e dono nunca são punidos', () => {
  const veredito = infracao({ gravidade: 'grave', tipo: 'malicioso' });
  assert.equal(decidirAcao({ veredito, ehAdmin: true }), 'nada');
  assert.equal(decidirAcao({ veredito, ehDono: true }), 'nada');
});

test('brincadeira e mensagem sem infração não são punidas', () => {
  assert.equal(decidirAcao({ veredito: infracao({ brincadeira: true, gravidade: 'grave' }) }), 'nada');
  assert.equal(decidirAcao({ veredito: { infracao: false, tipo: 'nenhum', brincadeira: false, gravidade: 'leve' } }), 'nada');
  assert.equal(decidirAcao({ veredito: null }), 'nada');
});

test('infração leve: primeiro aviso, depois remoção; infração grave remove direto', () => {
  assert.equal(decidirAcao({ veredito: infracao(), avisosAnteriores: 0 }), 'avisar');
  assert.equal(decidirAcao({ veredito: infracao(), avisosAnteriores: REGRAS_MODERACAO.avisosAntesDeRemover }), 'remover');
  assert.equal(decidirAcao({ veredito: infracao({ gravidade: 'grave', tipo: 'link' }) }), 'remover');
});

test('falando com administrador, bot sem ser admin ou modo "só aviso": nunca remove', () => {
  const grave = infracao({ gravidade: 'grave', tipo: 'malicioso' });
  assert.equal(decidirAcao({ veredito: grave, alvoEhAdmin: true }), 'avisar');
  assert.equal(decidirAcao({ veredito: grave, botEhAdmin: false }), 'avisar');
  assert.equal(decidirAcao({ veredito: grave, soAviso: true, avisosAnteriores: 5 }), 'avisar');
});

test('aviso vence depois de 24 horas', () => {
  const agora = Date.now();
  assert.equal(avisosValidos([agora - 25 * 60 * 60 * 1000, agora - 60 * 1000], agora).length, 1);
});

test('resposta da IA: lê o JSON mesmo com texto em volta e recusa resposta confusa', () => {
  const v = lerVeredito('Claro! {"infracao": true, "tipo": "divulgacao", "brincadeira": false, "gravidade": "grave", "motivo": "convite", "aviso": "aqui não, tá?"} pronto');
  assert.equal(v.infracao, true);
  assert.equal(v.tipo, 'divulgacao');
  assert.equal(v.gravidade, 'grave');
  assert.equal(lerVeredito('não sei dizer'), null);
  assert.equal(lerVeredito('{"infracao": "talvez"}'), null);
  // infração sem tipo conhecido não vale como infração
  assert.equal(lerVeredito('{"infracao": true, "tipo": "outro"}').infracao, false);
  assert.ok(textoDoAviso(infracao()).length > 8);
});

function grupoFalso() {
  const enviados = [];
  const removidos = [];
  return {
    enviados, removidos,
    sock: {
      sendMessage: async (_g, conteudo) => { enviados.push(conteudo); },
      groupParticipantsUpdate: async (_g, quem, acao) => { removidos.push([quem[0], acao]); },
      groupMetadata: async () => ({ participants: [{ id: '5511999990000@s.whatsapp.net', admin: 'admin' }, { id: '5511888880000@s.whatsapp.net' }] })
    }
  };
}
const ia = (resposta) => async (_m, _t, _n, _e, limpar) => ({ texto: limpar(JSON.stringify(resposta)), origem: 'chave' });
const mensagem = (texto, contextInfo) => ({ key: { id: 'x' }, message: contextInfo ? { extendedTextMessage: { text: texto, contextInfo } } : { conversation: texto } });

test('fluxo: brincadeira não apaga, não avisa e não remove', async () => {
  limparEsperaDaModeracao();
  const g = grupoFalso();
  const r = await moderarComIA({
    sock: g.sock, info: mensagem('me chama no pv kkkk brincadeira'), grupo: 'g1', pessoa: '5511888880000@s.whatsapp.net',
    suspeitas: ['pv'], botEhAdmin: true, pedirIA: ia({ infracao: false, tipo: 'nenhum', brincadeira: true, gravidade: 'leve' })
  });
  assert.equal(r.acao, 'nada');
  assert.equal(g.enviados.length, 0);
  assert.equal(g.removidos.length, 0);
});

test('fluxo: infração grave apaga a mensagem e remove o membro', async () => {
  limparEsperaDaModeracao();
  const g = grupoFalso();
  const r = await moderarComIA({
    sock: g.sock, info: mensagem('entrem no meu grupo chat.whatsapp.com/AbCdEfGhIjKlMn'), grupo: 'g1', pessoa: '5511888880000@s.whatsapp.net',
    suspeitas: ['divulgacao', 'link'], botEhAdmin: true,
    pedirIA: ia({ infracao: true, tipo: 'divulgacao', brincadeira: false, gravidade: 'grave', motivo: 'convite', aviso: '' })
  });
  assert.equal(r.acao, 'remover');
  assert.deepEqual(g.removidos, [['5511888880000@s.whatsapp.net', 'remove']]);
  assert.ok(g.enviados.some((m) => m.delete));
});

test('fluxo: falando com administrador, não remove mesmo em infração grave', async () => {
  limparEsperaDaModeracao();
  const g = grupoFalso();
  const r = await moderarComIA({
    sock: g.sock, info: mensagem('vou te expor', { participant: '5511999990000@s.whatsapp.net' }), grupo: 'g1',
    pessoa: '5511888880000@s.whatsapp.net', suspeitas: ['malicioso'], botEhAdmin: true,
    pedirIA: ia({ infracao: true, tipo: 'malicioso', brincadeira: false, gravidade: 'grave', motivo: 'ameaça', aviso: 'pega leve aí, tá?' })
  });
  assert.equal(r.acao, 'avisar');
  assert.equal(g.removidos.length, 0);
  assert.ok(g.enviados.some((m) => /pega leve/.test(m.text || '')));
});

test('fluxo: sem resposta da IA, ninguém é punido por este módulo', async () => {
  limparEsperaDaModeracao();
  const g = grupoFalso();
  const r = await moderarComIA({
    sock: g.sock, info: mensagem('me chama no pv'), grupo: 'g1', pessoa: '5511888880000@s.whatsapp.net',
    suspeitas: ['pv'], botEhAdmin: true, pedirIA: async () => ({ texto: 'Tô te ouvindo.', origem: 'pronta' })
  });
  assert.equal(r, null);
  assert.equal(g.enviados.length, 0);
  assert.equal(g.removidos.length, 0);
});

test('fluxo: várias infrações leves enquanto a IA pensa dão um aviso e depois a remoção', async () => {
  limparEsperaDaModeracao();
  const g = grupoFalso();
  const liberar = [];
  const iaLenta = (_m, _t, _n, _e, limpar) => new Promise((resolve) => {
    liberar.push(() => resolve({ texto: limpar(JSON.stringify(infracao())), origem: 'chave' }));
  });
  let avisos = 0;
  const julgar = () => moderarComIA({
    sock: g.sock, info: mensagem('me chama no pv'), grupo: 'g1', pessoa: '5511888880000@s.whatsapp.net',
    suspeitas: ['pv'], botEhAdmin: true, forcar: true, pedirIA: iaLenta,
    avisosAnteriores: () => avisos,
    aoDecidir: (acao) => { avisos = acao === 'avisar' ? avisos + 1 : 0; }
  });
  const analises = [julgar(), julgar(), julgar()];
  liberar.forEach((responder) => responder());
  const resultados = await Promise.all(analises);
  assert.deepEqual(resultados.map((r) => r.acao), ['avisar', 'remover', 'nada']);
  assert.equal(g.removidos.length, 1);
  assert.equal(g.enviados.filter((m) => m.text).length, 2); // um aviso e um comunicado de remoção
  assert.equal(g.enviados.filter((m) => m.delete).length, 3); // as três mensagens são apagadas
});
