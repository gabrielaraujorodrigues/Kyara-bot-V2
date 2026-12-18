// 🛡️ KYARA GUARDIÃ
// 1) Anti-nudez: analisa fotos, figurinhas, vídeos/GIFs e mídias de
//    visualização única enviadas no grupo. Se for conteúdo +18, apaga a
//    mensagem, remove quem enviou e manda um áudio da Kyara.
// 2) Anti-briga: só age quando há uma briga de verdade (troca de ataques,
//    ameaça ou alguém atacando sem parar). Avisa em áudio marcando os
//    envolvidos e remove na hora quem continuar depois do aviso.
//
// Comandos (admins): antinudez on|off  •  antibriga on|off

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { downloadContentFromMessage } from 'baileys';
import { ensureBinaries } from '../utils/binarios.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIDIAS_DIR = path.resolve(__dirname, '..', '..', 'midias');
const CONFIG_FILE = path.resolve(__dirname, '..', '..', 'database', 'guardiao.json');
const AUDIO_NUDEZ = path.join(MIDIAS_DIR, 'guardiao-nudez.ogg');
const AUDIO_BRIGA = path.join(MIDIAS_DIR, 'guardiao-briga.ogg');

// Limites de detecção (0 a 1). Quanto menor, mais rígido.
export const LIMITES_NUDEZ = {
  porn: 0.7,
  hentai: 0.75,
  soma: 0.85
};

const TAMANHO_MAXIMO_MIDIA = 30 * 1024 * 1024;
const INTERVALO_AVISO_BRIGA_MS = 45 * 1000;
const JANELA_ULTIMA_FALA_MS = 3 * 60 * 1000;

/* ───────────────────────── Configuração por grupo ───────────────────────── */

let cacheConfig = null;

function lerConfig() {
  if (cacheConfig) return cacheConfig;
  try {
    cacheConfig = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    cacheConfig = {};
  }
  if (!cacheConfig.grupos || typeof cacheConfig.grupos !== 'object') {
    cacheConfig.grupos = {};
  }
  return cacheConfig;
}

function salvarConfig() {
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cacheConfig, null, 2));
  } catch (error) {
    console.error('[GUARDIÃ] Não consegui salvar a configuração:', error?.message || error);
  }
}

// As duas proteções vêm ligadas em todos os grupos.
export function protecaoLigada(grupo, nome) {
  const valor = lerConfig().grupos?.[grupo]?.[nome];
  return valor !== false;
}

export function definirProtecao(grupo, nome, ligada) {
  const config = lerConfig();
  config.grupos[grupo] = { ...(config.grupos[grupo] || {}), [nome]: !!ligada };
  salvarConfig();
}

/* ───────────────────────────── Anti-briga ───────────────────────────── */

export function normalizarTexto(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[@4]/g, 'a')
    .replace(/3/g, 'e')
    .replace(/1/g, 'i')
    .replace(/0/g, 'o')
    .replace(/\$/g, 's')
    // "putaaaa" -> "puta", mantendo letras dobradas normais (rr, ss).
    .replace(/([a-z])\1{2,}/g, '$1')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Frases de insulto (texto já normalizado, sem acento).
const FRASES_INSULTO = [
  'sua puta', 'seu puto', 'filho da puta', 'filha da puta', 'filho de uma puta',
  'filha de uma puta', 'fdp', 'vai se foder', 'vai se fuder', 'vai te foder',
  'vai se ferrar', 'vai tomar no cu', 'vai toma no cu', 'tomar no cu', 'vtnc',
  'vsf', 'vai a merda', 'vai pra merda', 'vai pro inferno', 'cala a boca',
  'cala boca', 'cale a boca', 'merece morrer', 'devia morrer', 'deveria morrer',
  'tomara que morra', 'se mata', 'vai morrer', 'vou te matar', 'vou te bater',
  'vou te quebrar', 'te arrebento', 'vou te arrebentar', 'nao sabe nem brincar',
  'nao sabe brincar', 'nem sabe brincar', 'seu merda', 'sua merda', 'seu bosta',
  'sua bosta', 'seu lixo', 'sua lixo', 'seu verme', 'sua verme', 'seu nojento',
  'sua nojenta', 'seu burro', 'sua burra', 'seu inutil', 'sua inutil',
  'seu animal', 'sua animal', 'seu doente', 'sua doente', 'seu ridiculo',
  'sua ridicula', 'seu palhaco', 'sua palhaca', 'seu fracassado',
  'sua fracassada', 'seu covarde', 'sua covarde', 'seu feio', 'sua feia',
  'sua vaca', 'sua cadela', 'sua cachorra', 'sua piranha', 'sua galinha',
  'seu corno', 'sua corna', 'ninguem gosta de voce', 'ninguem te suporta',
  'ninguem te quer', 'some daqui', 'sai daqui seu', 'sai daqui sua',
  'cara de pau no cu', 'pau no cu', 'pau no seu cu', 'chupa meu', 'lambe meu'
];

// Palavras que sozinhas já contam como insulto.
const PALAVRAS_INSULTO = [
  'arrombado', 'arrombada', 'arrombados', 'desgracado', 'desgracada',
  'vagabundo', 'vagabunda', 'vadia', 'piranha', 'puta', 'putinha', 'prostituta',
  'rapariga', 'quenga', 'biscate', 'otario', 'otaria', 'babaca', 'idiota',
  'imbecil', 'retardado', 'retardada', 'mongol', 'mongoloide', 'debil',
  'cuzao', 'cuzona', 'cusao', 'viado', 'viadinho', 'bicha', 'boiola', 'baitola',
  'corno', 'corna', 'trouxa', 'escroto', 'escrota', 'canalha', 'safado',
  'safada', 'pilantra', 'verme', 'lixo', 'nojento', 'nojenta', 'burro',
  'burra', 'jumento', 'jumenta', 'anta', 'energumeno', 'fracassado',
  'fracassada', 'inutil', 'pnc', 'fdp', 'vsf', 'vtnc', 'tnc', 'macaco',
  'macaca', 'preto imundo', 'gordo escroto', 'baleia', 'demente', 'mane',
  'ze ruela', 'bosta', 'merdinha', 'bostinha', 'insuportavel', 'ridiculo',
  'ridicula', 'covarde', 'falsa', 'falso', 'fofoqueira', 'fofoqueiro',
  'invejosa', 'invejoso', 'cachorra', 'cadela', 'galinha', 'vaca'
];

// Palavras da lista acima que são comuns em conversa normal: só contam
// quando a mensagem é dirigida a alguém (resposta, marcação, "seu/sua/voce").
const PALAVRAS_AMBIGUAS = new Set([
  'lixo', 'burro', 'burra', 'anta', 'trouxa', 'verme', 'baleia', 'galinha',
  'vaca', 'macaco', 'macaca', 'falsa', 'falso', 'bosta', 'corno', 'corna',
  'puta', 'inutil', 'mane', 'jumento', 'jumenta', 'cachorra', 'cadela',
  'ridiculo', 'ridicula', 'covarde', 'insuportavel', 'nojento', 'nojenta',
  'safado', 'safada', 'bicha', 'debil', 'fofoqueira', 'fofoqueiro',
  'invejosa', 'invejoso'
]);

const escapar = (texto) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const REGEX_FRASES = new RegExp(`(?:^| )(?:${FRASES_INSULTO.map(escapar).join('|')})(?= |$)`);
const REGEX_PALAVRAS = new RegExp(`(?:^| )(${PALAVRAS_INSULTO.map(escapar).join('|')})(?:s|es)?(?= |$)`, 'g');
const REGEX_DIRIGIDA = /(?:^| )(?:seu|sua|seus|suas|voce|voces|vc|vcs|tu|teu|tua|esse|essa|esses|essas|es|e um|e uma)(?= |$)/;

/**
 * Diz se o texto contém insulto.
 * `dirigida` = a mensagem responde ou marca alguém.
 */
export function detectarInsulto(texto, dirigida = false) {
  const limpo = normalizarTexto(texto);
  if (!limpo) return null;

  const frase = limpo.match(REGEX_FRASES);
  if (frase) return frase[0].trim();

  const paraAlguem = dirigida || REGEX_DIRIGIDA.test(limpo);
  REGEX_PALAVRAS.lastIndex = 0;
  let achado;
  while ((achado = REGEX_PALAVRAS.exec(limpo))) {
    const palavra = achado[1];
    if (!PALAVRAS_AMBIGUAS.has(palavra) || paraAlguem) return palavra;
    // Volta um caractere: o espaço final pode ser o início da próxima palavra.
    REGEX_PALAVRAS.lastIndex = Math.max(achado.index + 1, REGEX_PALAVRAS.lastIndex - 1);
  }
  return null;
}

/* ───────────── Briga de verdade (não é só um palavrão solto) ───────────── */

export const REGRAS_BRIGA = {
  janelaMs: 5 * 60 * 1000,        // os ataques precisam acontecer dentro deste tempo
  ataquesMesmoAutor: 3,           // uma pessoa atacando alguém 3 vezes seguidas
  ataquesCadaLado: 2,             // ou duas pessoas se atacando 2 vezes cada
  avisoValeMs: 15 * 60 * 1000     // depois do aviso, quem atacar de novo neste tempo é removido
};

const REGEX_AMEACA = /(?:^| )(?:vou te (?:matar|bater|quebrar|arrebentar|pegar|achar|encher de)|te arrebento|te mato|te quebro|te pego la fora|merece morrer|devia morrer|deveria morrer|tomara que morra|se mata)(?= |$)/;

const numeroDe = (jid) => String(jid || '').split('@')[0].split(':')[0];

/**
 * Diz se a mensagem é um ataque a outra pessoa (insulto dirigido ou ameaça).
 * Um palavrão solto, sem ser para ninguém, não conta.
 */
export function ehAtaque(texto, dirigida = false) {
  const limpo = normalizarTexto(texto);
  if (!limpo) return null;
  if (REGEX_AMEACA.test(limpo)) return { insulto: limpo.match(REGEX_AMEACA)[0].trim(), ameaca: true };
  const insulto = detectarInsulto(texto, dirigida);
  if (!insulto) return null;
  const paraAlguem = dirigida || REGEX_DIRIGIDA.test(limpo) || REGEX_FRASES.test(limpo);
  return paraAlguem ? { insulto, ameaca: false } : null;
}

/**
 * Regra pura: recebe os ataques recentes do grupo e diz se já é uma briga.
 * ataques = [{ de, para: [jids], quando, ameaca }]
 */
export function avaliarBriga(ataques, agora = Date.now(), regras = REGRAS_BRIGA) {
  const recentes = (ataques || []).filter((a) => agora - a.quando <= regras.janelaMs);
  const ultimo = recentes[recentes.length - 1];
  if (!ultimo) return { briga: false, envolvidos: [] };

  const mesmo = (a, b) => numeroDe(a) === numeroDe(b);
  const porAutor = new Map();
  for (const a of recentes) {
    const chave = numeroDe(a.de);
    porAutor.set(chave, [...(porAutor.get(chave) || []), a]);
  }
  const unicos = (lista) => {
    const vistos = new Set();
    return lista.filter((jid) => jid && !vistos.has(numeroDe(jid)) && vistos.add(numeroDe(jid)));
  };

  // 1) Ameaça direta a alguém.
  if (ultimo.ameaca) return { briga: true, motivo: 'ameaca', envolvidos: unicos([ultimo.de, ...ultimo.para]) };

  // 2) Um atacou o outro e o outro devolveu.
  const devolvido = recentes.find((a) => !mesmo(a.de, ultimo.de) &&
    (ultimo.para.some((p) => mesmo(p, a.de)) || a.para.some((p) => mesmo(p, ultimo.de))));
  if (devolvido) return { briga: true, motivo: 'troca', envolvidos: unicos([ultimo.de, devolvido.de]) };

  // 3) Duas ou mais pessoas atacando várias vezes ao mesmo tempo.
  const quentes = [...porAutor.values()].filter((lista) => lista.length >= regras.ataquesCadaLado);
  if (quentes.length >= 2) return { briga: true, motivo: 'discussao', envolvidos: unicos(quentes.map((l) => l[0].de)) };

  // 4) A mesma pessoa atacando alguém sem parar.
  const doAutor = porAutor.get(numeroDe(ultimo.de)) || [];
  if (doAutor.length >= regras.ataquesMesmoAutor) {
    return { briga: true, motivo: 'insistencia', envolvidos: unicos([ultimo.de, ...doAutor.flatMap((a) => a.para)]) };
  }
  return { briga: false, envolvidos: [] };
}

/** Quem já foi avisado e ataca de novo dentro do prazo deve ser removido. */
export function deveRemoverPorBriga(avisadoEm, agora = Date.now(), regras = REGRAS_BRIGA) {
  return !!avisadoEm && agora - avisadoEm <= regras.avisoValeMs;
}

const ultimasFalas = new Map(); // grupo -> [{ jid, quando }]
const brigas = new Map(); // grupo -> { ataques: [], avisados: Map(numero -> quando), ultimoAviso }

function estadoBriga(grupo) {
  if (!brigas.has(grupo)) brigas.set(grupo, { ataques: [], avisados: new Map(), ultimoAviso: 0 });
  return brigas.get(grupo);
}

function registrarFala(grupo, jid) {
  const lista = (ultimasFalas.get(grupo) || []).filter((item) => item.jid !== jid);
  lista.push({ jid, quando: Date.now() });
  ultimasFalas.set(grupo, lista.slice(-6));
}

function ultimoOutroFalante(grupo, jid) {
  const lista = ultimasFalas.get(grupo) || [];
  for (let i = lista.length - 1; i >= 0; i -= 1) {
    const item = lista[i];
    if (item.jid !== jid && Date.now() - item.quando <= JANELA_ULTIMA_FALA_MS) {
      return item.jid;
    }
  }
  return null;
}

function contextoDaMensagem(message) {
  const conteudo = desembrulhar(message);
  for (const valor of Object.values(conteudo || {})) {
    if (valor && typeof valor === 'object' && valor.contextInfo) return valor.contextInfo;
  }
  return {};
}

async function enviarAudio(sock, grupo, arquivo, mentions = [], quoted) {
  if (!fs.existsSync(arquivo)) return false;
  await sock.sendMessage(
    grupo,
    {
      audio: fs.readFileSync(arquivo),
      mimetype: 'audio/ogg; codecs=opus',
      ptt: true,
      mentions,
      contextInfo: mentions.length ? { mentionedJid: mentions } : undefined
    },
    quoted ? { quoted } : undefined
  );
  return true;
}

const marcar = (jids) => jids.map((jid) => `@${numeroDe(jid)}`).join(' ');

async function tratarBriga({ sock, info, grupo, remetente, texto, botJids, ehAdmin, botEhAdmin, ehDono }) {
  const contexto = contextoDaMensagem(info.message);
  const marcados = (contexto.mentionedJid || []).filter(Boolean);
  const respondido = contexto.participant || null;
  const dirigida = marcados.length > 0 || !!respondido;

  const anterior = ultimoOutroFalante(grupo, remetente);
  registrarFala(grupo, remetente);

  const ataque = ehAtaque(texto, dirigida);
  if (!ataque) return false;

  const ehBot = (jid) => botJids.some((bot) => numeroDe(bot) === numeroDe(jid));
  const alvos = [...marcados, respondido].filter(Boolean);
  if (!alvos.length && anterior) alvos.push(anterior);
  const para = alvos.filter((jid) => !ehBot(jid) && numeroDe(jid) !== numeroDe(remetente));
  if (!para.length) return false; // xingou a própria Kyara ou ninguém: não é briga entre membros

  const agora = Date.now();
  const st = estadoBriga(grupo);

  // Já foi avisado e continuou: remoção na hora.
  if (deveRemoverPorBriga(st.avisados.get(numeroDe(remetente)), agora)) {
    if (botEhAdmin && !ehAdmin && !ehDono) {
      try {
        await sock.groupParticipantsUpdate(grupo, [remetente], 'remove');
        st.avisados.delete(numeroDe(remetente));
        await sock.sendMessage(grupo, {
          text: `🚫 @${numeroDe(remetente)} foi removido(a) por continuar a briga depois do aviso.`,
          mentions: [remetente]
        });
        console.log(`[GUARDIÃ] Removido por briga em ${grupo}: ${numeroDe(remetente)}`);
        return true;
      } catch (error) {
        console.warn('[GUARDIÃ] Não consegui remover por briga:', error?.message || error);
      }
    } else if (agora - st.ultimoAviso >= INTERVALO_AVISO_BRIGA_MS) {
      st.ultimoAviso = agora;
      await sock.sendMessage(grupo, {
        text: botEhAdmin
          ? `⚠️ @${numeroDe(remetente)} chega de briga! Você já foi avisado(a).`
          : `⚠️ @${numeroDe(remetente)} continuou a briga. Preciso ser administradora para remover.`,
        mentions: [remetente]
      }, { quoted: info });
    }
    return false;
  }

  st.ataques = [...st.ataques.filter((a) => agora - a.quando <= REGRAS_BRIGA.janelaMs), { de: remetente, para, quando: agora, ameaca: ataque.ameaca }].slice(-30);

  const resultado = avaliarBriga(st.ataques, agora);
  if (!resultado.briga) return false;
  if (agora - st.ultimoAviso < INTERVALO_AVISO_BRIGA_MS) return false;
  st.ultimoAviso = agora;

  const envolvidos = resultado.envolvidos.filter((jid) => jid && !ehBot(jid));
  if (!envolvidos.length) return false;
  for (const jid of envolvidos) st.avisados.set(numeroDe(jid), agora);

  await sock.sendMessage(
    grupo,
    {
      text: `⚠️ ${marcar(envolvidos)}\nParem com a briga *agora*. Quem continuar será removido do grupo na hora.`,
      mentions: envolvidos
    },
    { quoted: info }
  );
  await enviarAudio(sock, grupo, AUDIO_BRIGA, envolvidos);
  console.log(`[GUARDIÃ] Briga detectada em ${grupo} (${resultado.motivo}: "${ataque.insulto}")`);
  return true;
}

/* ───────────────────────────── Anti-nudez ───────────────────────────── */

const EMBRULHOS = [
  'ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2',
  'viewOnceMessageV2Extension', 'documentWithCaptionMessage', 'editedMessage'
];

function desembrulhar(message) {
  let atual = message || {};
  for (let i = 0; i < 6; i += 1) {
    const chave = EMBRULHOS.find((nome) => atual?.[nome]?.message);
    if (!chave) break;
    atual = atual[chave].message;
  }
  return atual || {};
}

/** Devolve a mídia analisável da mensagem (foto, figurinha, vídeo/GIF). */
export function extrairMidia(message) {
  const conteudo = desembrulhar(message);
  const visuUnica = !!(
    message?.viewOnceMessage || message?.viewOnceMessageV2 ||
    message?.viewOnceMessageV2Extension
  );

  if (conteudo.imageMessage) {
    return { tipo: 'image', midia: conteudo.imageMessage, visuUnica: visuUnica || !!conteudo.imageMessage.viewOnce };
  }
  if (conteudo.stickerMessage) {
    return { tipo: 'sticker', midia: conteudo.stickerMessage, visuUnica: false };
  }
  if (conteudo.videoMessage) {
    return { tipo: 'video', midia: conteudo.videoMessage, visuUnica: visuUnica || !!conteudo.videoMessage.viewOnce };
  }
  const doc = conteudo.documentMessage;
  if (doc && /^image\//i.test(doc.mimetype || '')) {
    return { tipo: 'document', midia: doc, visuUnica: false, imagemEmDocumento: true };
  }
  return null;
}

async function baixarMidia(midia, tipo) {
  const stream = await downloadContentFromMessage(midia, tipo);
  const partes = [];
  let total = 0;
  for await (const parte of stream) {
    total += parte.length;
    if (total > TAMANHO_MAXIMO_MIDIA) throw new Error('mídia grande demais');
    partes.push(parte);
  }
  return Buffer.concat(partes);
}

let modeloPromise = null;

export async function carregarModelo() {
  if (!modeloPromise) {
    modeloPromise = (async () => {
      const tf = await import('@tensorflow/tfjs');
      const nsfwjs = await import('nsfwjs');
      try { tf.enableProdMode(); } catch {}
      await tf.ready();
      const carregar = nsfwjs.load || nsfwjs.default?.load;
      const modelo = await carregar('MobileNetV2');
      const { default: sharp } = await import('sharp');
      console.log('[GUARDIÃ] Detector de nudez carregado.');
      return { tf, modelo, sharp };
    })().catch((error) => {
      modeloPromise = null;
      throw error;
    });
  }
  return modeloPromise;
}

async function classificarQuadro(entrada, opcoes = {}) {
  const { tf, modelo, sharp } = await carregarModelo();
  const { data, info } = await sharp(entrada, opcoes)
    .flatten({ background: '#ffffff' })
    .resize(224, 224, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const tensor = tf.tensor3d(new Uint8Array(data), [info.height, info.width, 3], 'int32');
  try {
    const previsoes = await modelo.classify(tensor);
    const notas = {};
    for (const item of previsoes) notas[item.className.toLowerCase()] = item.probability;
    return notas;
  } finally {
    tensor.dispose();
  }
}

export function ehNudez(notas, limites = LIMITES_NUDEZ) {
  const porn = notas?.porn || 0;
  const hentai = notas?.hentai || 0;
  return porn >= limites.porn || hentai >= limites.hentai || porn + hentai >= limites.soma;
}

function extrairQuadrosDoVideo(buffer) {
  return new Promise((resolve) => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'kyara-guard-'));
    const entrada = path.join(pasta, 'video.bin');
    fs.writeFileSync(entrada, buffer);
    try { ensureBinaries(); } catch {}

    const limpar = () => { try { fs.rmSync(pasta, { recursive: true, force: true }); } catch {} };
    const processo = spawn('ffmpeg', [
      '-v', 'error', '-y', '-i', entrada,
      '-vf', 'fps=1/2,scale=320:-2', '-frames:v', '5',
      path.join(pasta, 'q%02d.jpg')
    ], { stdio: 'ignore' });

    const tempo = setTimeout(() => { try { processo.kill('SIGKILL'); } catch {} }, 40000);
    const finalizar = () => {
      clearTimeout(tempo);
      let quadros = [];
      try {
        quadros = fs.readdirSync(pasta)
          .filter((nome) => nome.endsWith('.jpg'))
          .sort()
          .map((nome) => fs.readFileSync(path.join(pasta, nome)));
      } catch {}
      limpar();
      resolve(quadros);
    };
    processo.on('error', finalizar);
    processo.on('close', finalizar);
  });
}

/** Analisa um arquivo de mídia e diz se é conteúdo +18. */
export async function analisarMidia(buffer, tipo) {
  const resultados = [];

  if (tipo === 'video') {
    const quadros = await extrairQuadrosDoVideo(buffer);
    for (const quadro of quadros) {
      const notas = await classificarQuadro(quadro);
      resultados.push(notas);
      if (ehNudez(notas)) break;
    }
  } else {
    const { sharp } = await carregarModelo();
    let paginas = 1;
    try { paginas = (await sharp(buffer, { animated: true }).metadata()).pages || 1; } catch {}
    // Figurinha animada: olha o começo, o meio e o fim.
    const indices = [...new Set([0, Math.floor(paginas / 2), paginas - 1])].filter((i) => i >= 0);
    for (const pagina of indices) {
      const notas = await classificarQuadro(buffer, paginas > 1 ? { page: pagina } : {});
      resultados.push(notas);
      if (ehNudez(notas)) break;
    }
  }

  const pior = resultados.reduce(
    (melhor, notas) => ((notas.porn || 0) + (notas.hentai || 0) > (melhor.porn || 0) + (melhor.hentai || 0) ? notas : melhor),
    resultados[0] || {}
  );
  return { nudez: resultados.some((notas) => ehNudez(notas)), notas: pior };
}

async function tratarNudez({ sock, info, grupo, remetente, ehAdmin, botEhAdmin }) {
  const achada = extrairMidia(info.message);
  if (!achada) return false;

  let buffer;
  try {
    buffer = await baixarMidia(achada.midia, achada.tipo);
  } catch (error) {
    console.warn('[GUARDIÃ] Não consegui baixar a mídia:', error?.message || error);
    return false;
  }

  const tipoAnalise = achada.tipo === 'video' ? 'video' : 'image';
  const { nudez, notas } = await analisarMidia(buffer, tipoAnalise);
  if (!nudez) return false;

  console.log(
    `[GUARDIÃ] Conteúdo +18 em ${grupo} por ${numeroDe(remetente)} ` +
    `(${achada.tipo}${achada.visuUnica ? ', visualização única' : ''}) ` +
    `porn=${(notas.porn || 0).toFixed(2)} hentai=${(notas.hentai || 0).toFixed(2)}`
  );

  try {
    await sock.sendMessage(grupo, { delete: info.key });
  } catch (error) {
    console.warn('[GUARDIÃ] Não consegui apagar a mensagem:', error?.message || error);
  }

  let removido = false;
  if (botEhAdmin && !ehAdmin) {
    try {
      await sock.groupParticipantsUpdate(grupo, [remetente], 'remove');
      removido = true;
    } catch (error) {
      console.warn('[GUARDIÃ] Não consegui remover o usuário:', error?.message || error);
    }
  }

  try {
    const enviado = await enviarAudio(sock, grupo, AUDIO_NUDEZ, [remetente]);
    if (!enviado || !botEhAdmin) {
      await sock.sendMessage(grupo, {
        text: botEhAdmin
          ? `🚫 Conteúdo +18 de @${numeroDe(remetente)} apagado${removido ? ' e usuário removido' : ''}.`
          : `🚫 @${numeroDe(remetente)} enviou conteúdo +18. Preciso ser administradora para apagar e remover.`,
        mentions: [remetente]
      });
    }
  } catch (error) {
    console.warn('[GUARDIÃ] Não consegui enviar o áudio:', error?.message || error);
  }
  return true;
}

/* ───────────────────────────── Entrada única ───────────────────────────── */

let avisouDetectorIndisponivel = false;

/**
 * Chamado para cada mensagem de grupo.
 * Devolve true quando a mensagem foi apagada por conteúdo +18.
 */
export async function handleKyaraGuardiao({
  sock, info, from, sender, isGroup, isGroupAdmin, isBotAdmin, isOwner,
  body, isCmd, botJids = []
}) {
  if (!isGroup || !info?.message || info.key?.fromMe) return false;

  if (protecaoLigada(from, 'antinudez') && !isOwner) {
    try {
      const apagada = await tratarNudez({
        sock, info, grupo: from, remetente: sender,
        ehAdmin: !!isGroupAdmin, botEhAdmin: !!isBotAdmin
      });
      if (apagada) return true;
    } catch (error) {
      if (!avisouDetectorIndisponivel) {
        avisouDetectorIndisponivel = true;
        console.error(
          '[GUARDIÃ] Detector de nudez indisponível (rode "npm install"):',
          error?.message || error
        );
      }
    }
  }

  if (protecaoLigada(from, 'antibriga') && body && !isCmd) {
    try {
      await tratarBriga({
        sock, info, grupo: from, remetente: sender, texto: body, botJids,
        ehAdmin: !!isGroupAdmin, botEhAdmin: !!isBotAdmin, ehDono: !!isOwner
      });
    } catch (error) {
      console.error('[GUARDIÃ] Erro no anti-briga:', error?.message || error);
    }
  }
  return false;
}

export function ehComandoGuardiao(command) {
  return ['antinudez', 'antinude', 'antibriga'].includes(String(command || '').toLowerCase());
}

export async function handleComandoGuardiao({
  command, q, from, isGroup, isGroupAdmin, isOwner, reply, prefix = '/'
}) {
  if (!isGroup) return reply('❌ Esse comando só funciona em grupos.');
  if (!isGroupAdmin && !isOwner) return reply('❌ Apenas administradores podem usar esse comando.');

  const nome = String(command).toLowerCase() === 'antibriga' ? 'antibriga' : 'antinudez';
  const rotulo = nome === 'antibriga' ? 'Anti-briga' : 'Anti-nudez';
  const opcao = String(q || '').trim().toLowerCase();

  if (['on', 'ligar', 'ativar', '1'].includes(opcao)) {
    definirProtecao(from, nome, true);
    return reply(`✅ *${rotulo} ligado* neste grupo.`);
  }
  if (['off', 'desligar', 'desativar', '0'].includes(opcao)) {
    definirProtecao(from, nome, false);
    return reply(`⚠️ *${rotulo} desligado* neste grupo.`);
  }
  const estado = protecaoLigada(from, nome) ? 'ligado ✅' : 'desligado ❌';
  return reply(`🛡️ *${rotulo}* está ${estado}\n\nUse: ${prefix}${nome} on  ou  ${prefix}${nome} off`);
}
