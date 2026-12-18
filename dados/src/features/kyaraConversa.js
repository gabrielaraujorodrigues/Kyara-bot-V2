// 🗣️ KYARA CONVERSA
// Quando alguém puxa assunto com a Kyara no grupo ("oi bot, tudo bem?",
// marcando ou respondendo a ela), a Kyara lê a mensagem, pensa a resposta
// com IA e responde em ÁUDIO. A conversa continua por alguns minutos sem a
// pessoa precisar chamar de novo. O dono do bot também pode conversar.
//
// IA usada, em ordem:
//  1. Chave própria (recomendado). Coloque em dados/config/ia-conversa.json:
//       { "apiKey": "SUA_CHAVE", "baseUrl": "https://api.groq.com/openai/v1", "model": "" }
//     ou nas variáveis KYARA_IA_KEY / KYARA_IA_URL / KYARA_IA_MODEL.
//     Serve qualquer serviço compatível com a OpenAI (Groq, Gemini, OpenAI...).
//  2. IA pública sem chave (limitada a 1 resposta a cada 45 segundos).
//  3. IA local do bot (llama, porta 8080), se estiver ligada.
//  4. Respostas prontas simples, para a Kyara nunca ficar muda.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE = path.resolve(__dirname, '..', '..', 'config', 'ia-conversa.json');

export const CONVERSA_ATIVA_MS = 2 * 60 * 1000; // a conversa segue por 2 minutos após a última resposta
const MAX_HISTORICO = 8;
const MAX_RESPOSTA = 320;

function lerConfigIA() {
  let arquivo = {};
  try { arquivo = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch {}
  return {
    apiKey: String(process.env.KYARA_IA_KEY || arquivo.apiKey || '').trim(),
    baseUrl: String(process.env.KYARA_IA_URL || arquivo.baseUrl || 'https://api.groq.com/openai/v1').trim().replace(/\/+$/, ''),
    model: String(process.env.KYARA_IA_MODEL || arquivo.model || '').trim()
  };
}

/* ───────────────────────────── Regras puras ───────────────────────────── */

/** A mensagem chama a Kyara pelo nome? */
export function chamouKyara(texto) {
  return /(^|[^a-z0-9])(bot|kyara|kiara)(?![a-z0-9])/i.test(String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
}

/** A Kyara deve responder a esta mensagem? */
export function deveConversar({ texto, falouComBot = false, ultimaResposta = 0, agora = Date.now() }) {
  const t = String(texto || '').trim();
  if (t.length < 2 || t.length > 600) return false;
  if (falouComBot || chamouKyara(t)) return true;
  return !!ultimaResposta && agora - ultimaResposta < CONVERSA_ATIVA_MS;
}

/** Deixa a resposta pronta para ser falada (sem emoji, sem símbolos, curta). */
export function limparParaFala(texto, limite = MAX_RESPOSTA) {
  let t = String(texto || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^(kyara|assistente|assistant|resposta)\s*:\s*/i, '')
    .replace(/[*_~`#>|]/g, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length > limite) {
    const corte = t.slice(0, limite);
    const fim = Math.max(corte.lastIndexOf('. '), corte.lastIndexOf('! '), corte.lastIndexOf('? '));
    t = fim > 60 ? corte.slice(0, fim + 1) : corte.replace(/\s+\S*$/, '') + '.';
  }
  return t;
}

/** Resposta pronta, usada só quando nenhuma IA respondeu. */
export function respostaPronta(texto, nome = '') {
  const t = String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const n = nome ? `, ${nome}` : '';
  if (/tudo bem|como (voce|vc|ce) (esta|ta)|ta bem|esta bem|como vai|td bem/.test(t)) return `Tô bem${n}! E você, como está?`;
  if (/bom dia/.test(t)) return `Bom dia${n}! Dormiu bem?`;
  if (/boa tarde/.test(t)) return `Boa tarde${n}! Como está o seu dia?`;
  if (/boa noite/.test(t)) return `Boa noite${n}! Como foi o seu dia?`;
  if (/obrigad|valeu|vlw/.test(t)) return `De nada${n}! Pode contar comigo.`;
  if (/quem (e|eh) (voce|vc)|seu nome|como (voce|vc) se chama/.test(t)) return 'Eu sou a Kyara, a guardiã aqui do grupo.';
  if (/\b(oi|ola|oie|opa|eai|e ai|salve|hey)\b/.test(t)) return `Oi${n}! Tudo bem com você?`;
  if (/\?\s*$/.test(String(texto || ''))) return `Boa pergunta${n}. Agora minha cabeça está lenta, me pergunta de novo daqui a pouquinho.`;
  return `Tô te ouvindo${n}. Me conta mais.`;
}

function montarSistema({ nome, ehDono, nomeDono, nomeBot }) {
  return [
    `Você é ${nomeBot || 'Kyara'}, uma garota de anime divertida, carinhosa e brincalhona que cuida de um grupo de WhatsApp.`,
    'Responda sempre em português do Brasil, de forma natural, como em uma conversa falada.',
    'Sua resposta vai virar ÁUDIO: use no máximo duas frases curtas, sem emojis, sem listas, sem asteriscos e sem links.',
    'Não diga que é uma IA nem fale de modelo, servidor ou programação. Termine, quando fizer sentido, devolvendo uma pergunta para a conversa continuar.',
    ehDono
      ? `Você está falando com o seu dono${nomeDono ? `, ${nomeDono}` : ''}. Trate com carinho e respeito especial.`
      : `Você está falando com ${nome || 'um membro do grupo'}.${nomeDono ? ` O seu dono é ${nomeDono}.` : ''}`
  ].join('\n');
}

/* ───────────────────────────── IA ───────────────────────────── */

let modeloEscolhido = '';

async function pedir(url, corpo, chave, timeout) {
  const resposta = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(chave ? { Authorization: `Bearer ${chave}` } : {}) },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(timeout)
  });
  const bruto = await resposta.text();
  if (!resposta.ok) {
    const erro = new Error(`HTTP ${resposta.status}: ${bruto.slice(0, 160)}`);
    erro.status = resposta.status;
    throw erro;
  }
  const texto = JSON.parse(bruto)?.choices?.[0]?.message?.content;
  if (!texto || !String(texto).trim()) throw new Error('resposta vazia');
  return String(texto);
}

// Escolhe sozinho um modelo de conversa quando nenhum foi configurado (ou o configurado não existe mais).
async function escolherModelo(cfg) {
  const resposta = await fetch(`${cfg.baseUrl}/models`, {
    headers: { Authorization: `Bearer ${cfg.apiKey}` }, signal: AbortSignal.timeout(15000)
  });
  if (!resposta.ok) throw new Error(`lista de modelos: HTTP ${resposta.status}`);
  const ids = ((await resposta.json())?.data || []).map((m) => String(m.id || '')).filter(Boolean)
    .filter((id) => !/whisper|tts|embed|guard|moderation|image|audio|speech|rerank|vision-preview|realtime|transcribe/i.test(id));
  const preferidos = [/llama-3\.3-70b/i, /llama.*70b/i, /gemini.*flash/i, /gpt-4o-mini/i, /mini/i, /flash/i, /llama/i, /gpt/i, /gemini/i];
  for (const regra of preferidos) {
    const achado = ids.find((id) => regra.test(id));
    if (achado) return achado;
  }
  if (!ids.length) throw new Error('nenhum modelo de conversa disponível');
  return ids[0];
}

async function iaComChave(mensagens) {
  const cfg = lerConfigIA();
  if (!cfg.apiKey) throw new Error('sem chave configurada');
  const corpo = (model) => ({ model, messages: mensagens, max_tokens: 160, temperature: 0.8 });
  let modelo = cfg.model || modeloEscolhido || (modeloEscolhido = await escolherModelo(cfg));
  try {
    return await pedir(`${cfg.baseUrl}/chat/completions`, corpo(modelo), cfg.apiKey, 25000);
  } catch (erro) {
    // Modelo configurado saiu do ar: escolhe outro e tenta mais uma vez.
    if (![400, 404].includes(erro.status)) throw erro;
    modelo = modeloEscolhido = await escolherModelo(cfg);
    return pedir(`${cfg.baseUrl}/chat/completions`, corpo(modelo), cfg.apiKey, 25000);
  }
}

let publicaLiberadaEm = 0;
async function iaPublica(mensagens) {
  if (Date.now() < publicaLiberadaEm) throw new Error('IA pública em intervalo');
  publicaLiberadaEm = Date.now() + 46000; // limite do serviço: 1 resposta a cada 45 segundos
  return pedir('https://text.pollinations.ai/openai', { model: 'openai-fast', messages: mensagens }, '', 25000);
}

async function iaLocal(mensagens) {
  const url = String(process.env.KYARA_AI_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  return pedir(`${url}/v1/chat/completions`, { model: 'local', messages: mensagens, max_tokens: 120, temperature: 0.7 }, '', 20000);
}

/** Pede a resposta para as IAs, em ordem. Devolve { texto, origem }. */
export async function responderComIA(mensagens, textoUsuario, nome) {
  for (const [origem, ia] of [['chave', iaComChave], ['publica', iaPublica], ['local', iaLocal]]) {
    try {
      const texto = limparParaFala(await ia(mensagens));
      if (texto) return { texto, origem };
    } catch (erro) {
      if (origem === 'chave' && !/sem chave/.test(erro.message)) {
        console.warn('[CONVERSA] IA com chave falhou:', String(erro.message).slice(0, 160));
      }
    }
  }
  return { texto: respostaPronta(textoUsuario, nome), origem: 'pronta' };
}

/* ───────────────────────────── Conversa ───────────────────────────── */

const conversas = new Map(); // grupo:pessoa → { historico, ultimaResposta, ocupado }

function conversaDe(chave) {
  if (!conversas.has(chave)) {
    if (conversas.size > 300) conversas.delete(conversas.keys().next().value);
    conversas.set(chave, { historico: [], ultimaResposta: 0, ocupado: false });
  }
  return conversas.get(chave);
}

/** Última vez que a Kyara respondeu a esta pessoa neste grupo. */
export function ultimaRespostaPara(grupo, pessoa) {
  return conversas.get(`${grupo}:${pessoa}`)?.ultimaResposta || 0;
}

/**
 * Responde em áudio. `gerarVoz(texto)` devolve o áudio em ogg/opus.
 * Devolve true quando respondeu.
 */
export async function conversarEmAudio({ sock, info, grupo, pessoa, texto, nome, ehDono, nomeDono, nomeBot, gerarVoz }) {
  const c = conversaDe(`${grupo}:${pessoa}`);
  if (c.ocupado) return false;
  c.ocupado = true;
  try {
    if (Date.now() - c.ultimaResposta > 15 * 60 * 1000) c.historico = [];
    const pergunta = String(texto).trim().slice(0, 600);
    const mensagens = [
      { role: 'system', content: montarSistema({ nome, ehDono, nomeDono, nomeBot }) },
      ...c.historico,
      { role: 'user', content: pergunta }
    ];
    sock.sendPresenceUpdate?.('recording', grupo).catch?.(() => {});
    const { texto: resposta, origem } = await responderComIA(mensagens, pergunta, nome);

    c.historico.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
    c.historico = c.historico.slice(-MAX_HISTORICO);
    c.ultimaResposta = Date.now();

    try {
      const audio = await gerarVoz(resposta);
      await sock.sendMessage(grupo, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: info });
    } catch (erro) {
      // Sem voz, responde por escrito para a pessoa não ficar sem resposta.
      console.error('[CONVERSA] Voz:', String(erro?.message || erro).slice(0, 160));
      await sock.sendMessage(grupo, { text: resposta }, { quoted: info });
    }
    console.log(`[CONVERSA] Respondi (${origem}) para ${nome || pessoa}.`);
    return true;
  } catch (erro) {
    console.error('[CONVERSA]', erro?.message || erro);
    return false;
  } finally {
    c.ocupado = false;
    sock.sendPresenceUpdate?.('paused', grupo).catch?.(() => {});
  }
}
