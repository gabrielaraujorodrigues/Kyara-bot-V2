// 🗣️ KYARA CONVERSA
// Quando alguém puxa assunto com a Kyara no grupo ("oi bot, tudo bem?",
// marcando ou respondendo a ela), a Kyara lê a mensagem e pensa a resposta
// com IA, falando como uma mulher de verdade, administradora experiente do
// grupo: informal, curta e direta. Ela decide sozinha se responde por TEXTO
// ou por ÁUDIO (veja `escolherFormato`), como uma pessoa faria no zap.
// A conversa continua por alguns minutos sem a pessoa precisar chamar de
// novo. O dono do bot também pode conversar.
//
// IA usada, em ordem:
//  1. Chave própria (recomendado). Coloque em dados/config/ia-conversa.json:
//       { "apiKey": "SUA_CHAVE", "baseUrl": "https://api.groq.com/openai/v1", "model": "" }
//     ou nas variáveis KYARA_IA_KEY / KYARA_IA_URL / KYARA_IA_MODEL.
//     Serve qualquer serviço compatível com a OpenAI (Groq, Gemini, OpenAI...).
//     Para usar o Muse (Meta): crie a chave em https://dev.meta.ai e coloque em
//     "apiKey". O endereço e o modelo do Muse já vêm preenchidos.
//  2. IA pública sem chave (limitada a 1 resposta a cada 45 segundos). As
//     perguntas entram em uma fila curta e esperam a vez, em vez de receber
//     uma frase pronta repetida.
//  3. IA local do bot (llama, porta 8080), se estiver ligada.
//  4. Respostas prontas simples, para a Kyara nunca ficar muda.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE = path.resolve(__dirname, '..', '..', 'config', 'ia-conversa.json');

export const CONVERSA_ATIVA_MS = 2 * 60 * 1000; // a conversa segue por 2 minutos após a última resposta
const MAX_HISTORICO = 8;
const MAX_RESPOSTA = 220;
const MAX_RESPOSTA_TEXTO = 280;

export const MUSE_URL = 'https://api.meta.ai/v1';
export const MUSE_MODELO = 'muse-spark-1.3';

/** Regra pura: monta a configuração da IA a partir do arquivo e das variáveis de ambiente. */
export function montarConfigIA(arquivo = {}, env = {}) {
  const apiKey = String(env.KYARA_IA_KEY || env.MODEL_API_KEY || arquivo.apiKey || '').trim();
  let baseUrl = String(env.KYARA_IA_URL || arquivo.baseUrl || '').trim().replace(/\/+$/, '');
  let model = String(env.KYARA_IA_MODEL || arquivo.model || '').trim();
  // Chave do Muse (Meta) começa com "LLM_": usa o endereço e o modelo do Muse sozinho.
  const chaveDoMuse = /^LLM_/.test(apiKey);
  if (!baseUrl) baseUrl = chaveDoMuse ? MUSE_URL : 'https://api.groq.com/openai/v1';
  const ehMuse = /api\.meta\.ai/i.test(baseUrl);
  if (!model && ehMuse) model = MUSE_MODELO;
  return { apiKey, baseUrl, model, ehMuse };
}

function lerConfigIA() {
  let arquivo = {};
  try { arquivo = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch {}
  return montarConfigIA(arquivo, process.env);
}

/* ───────────────────────────── Regras puras ───────────────────────────── */

/** A mensagem chama a Kyara pelo nome? */
export function chamouKyara(texto) {
  return /(^|[^a-z0-9])(bot|kyara|kiara)(?![a-z0-9])/i.test(String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
}

/** A Kyara deve responder a esta mensagem? */
export function deveConversar({ texto, falouComBot = false, falouComOutro = false, ultimaResposta = 0, agora = Date.now() }) {
  const t = String(texto || '').trim();
  if (t.length < 2 || t.length > 600) return false;
  if (falouComBot || chamouKyara(t)) return true;
  // Respondendo ou marcando outra pessoa: a conversa não é com a Kyara.
  if (falouComOutro) return false;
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

/** Deixa a resposta pronta para ser enviada por escrito (mantém emoji e link, tira enfeite de IA). */
export function limparParaTexto(texto, limite = MAX_RESPOSTA_TEXTO) {
  let t = String(texto || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*(kyara|assistente|assistant|resposta)\s*:\s*/i, '')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["“”']+|["“”']+$/g, '')
    .trim();
  if (t.length > limite) {
    const corte = t.slice(0, limite);
    const fim = Math.max(corte.lastIndexOf('. '), corte.lastIndexOf('! '), corte.lastIndexOf('? '));
    t = fim > 60 ? corte.slice(0, fim + 1) : corte.replace(/\s+\S*$/, '');
  }
  return t;
}

/* ───────────────────── Texto ou áudio? (regras puras) ───────────────────── */

const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** A pessoa pediu para a Kyara responder por áudio? */
export function pediuAudio(texto) {
  const t = semAcento(texto);
  if (pediuTexto(texto)) return false;
  return /\b(manda|mande|envia|envie|responde|responda|fala|fale|grava|grave|diz|diga|solta)\b.{0,25}\b(audio|voz)\b|\b(por|em|no) (audio|voz)\b|\bquero (te )?(ouvir|escutar)\b|\b(ouvir|escutar) (a )?(sua|tua) voz\b/.test(t);
}

/** A pessoa pediu para a Kyara responder por escrito (ou disse que não pode ouvir)? */
export function pediuTexto(texto) {
  const t = semAcento(texto);
  return /\b(nao|n|nem|num)\s+(posso|consigo|da pra|to podendo|tenho como)\s+(ouvir|escutar)\b|\bsem audio\b|\b(nao|n|num)\s+(manda|mande|envia|envie|quero)\s+(mais\s+)?audio\b|\bpar[ae] de (mandar |enviar )?audio\b|\b(escreve|escreva|digita|digite)\b|\b(por|em|no) (texto|escrito|mensagem)\b/.test(t);
}

/** A resposta tem algo que só funciona por escrito (link, comando, número, lista)? */
export function precisaSerLida(resposta) {
  const r = String(resposta || '');
  return /https?:\/\/|www\.\S|\S+@\S+\.\S/i.test(r)       // link ou e-mail
    || /(^|\s)[\/!#.][a-z]{2,}/i.test(r)                   // comando do bot (/play, !menu)
    || /@\d{5,}/.test(r)                                    // marcação
    || /\d{5,}|\d+[.,:\/-]\d+/.test(r)                     // telefone, valor, horário, data
    || /\n\s*(\d+[.)]|[-*•])\s/.test(r);                   // lista
}

export const REGRAS_FORMATO = {
  curtaDemais: 24,        // resposta menor que isso sai por texto ("sim kkk", "tô bem e vc?")
  compridinha: 110,       // a partir daqui ninguém digita: maior chance de áudio
  chanceBase: 0.3,        // de cada 10 respostas comuns, umas 3 em áudio
  chanceComprida: 0.6,
  chanceDesabafo: 0.7,    // assunto pessoal pede voz
  maxAudiosSeguidos: 2,   // nunca 3 áudios seguidos no mesmo grupo
  textosParaSubir: 4,     // depois de 4 textos seguidos, o áudio fica mais provável
  subida: 0.3
};

/**
 * Decide se a resposta vai por 'texto' ou por 'audio', como uma pessoa faria:
 *  - por escrito: quando pedem, quando a resposta tem link/comando/número,
 *    quando é curtinha, e para não mandar áudio atrás de áudio;
 *  - por áudio: quando pedem, e com mais chance em resposta mais longa ou
 *    em conversa pessoal (desabafo, saudade, tristeza).
 * `ultimosFormatos` são os formatos das últimas respostas no grupo (mais recente no fim).
 * `prefereTexto` vale quando a pessoa já disse que não pode ouvir.
 */
export function escolherFormato({ pergunta = '', resposta = '', ultimosFormatos = [], prefereTexto = false, sorteio = Math.random() } = {}, regras = REGRAS_FORMATO) {
  const falavel = limparParaFala(resposta);
  if (!/[a-zà-ú0-9]/i.test(falavel)) return 'texto';   // só emoji: não tem o que falar
  if (pediuTexto(pergunta)) return 'texto';
  if (precisaSerLida(resposta)) return 'texto';
  if (pediuAudio(pergunta)) return 'audio';
  if (prefereTexto) return 'texto';
  if (falavel.length < regras.curtaDemais) return 'texto';

  const seguidos = (formato) => {
    let n = 0;
    for (let i = ultimosFormatos.length - 1; i >= 0 && ultimosFormatos[i] === formato; i--) n += 1;
    return n;
  };
  if (seguidos('audio') >= regras.maxAudiosSeguidos) return 'texto';

  let chance = regras.chanceBase;
  if (falavel.length >= regras.compridinha) chance = regras.chanceComprida;
  if (/\b(triste|chorei|chorando|chorar|desabaf|sozinh|saudade|ansios|ansiedade|deprimid|terminei|termino|me sentindo|to mal|tava mal|preocupad|com medo|nao aguento)/.test(semAcento(pergunta))) {
    chance = Math.max(chance, regras.chanceDesabafo);
  }
  if (seguidos('texto') >= regras.textosParaSubir) chance += regras.subida;
  return sorteio < chance ? 'audio' : 'texto';
}

const formatosDosGrupos = new Map(); // grupo → ['texto', 'audio', ...]

/** Formatos das últimas respostas da Kyara neste grupo. */
export function formatosRecentes(grupo) {
  return formatosDosGrupos.get(grupo) || [];
}

/** Anota o formato da resposta que acabou de sair. */
export function registrarFormato(grupo, formato) {
  if (!grupo) return;
  if (!formatosDosGrupos.has(grupo)) {
    if (formatosDosGrupos.size > 200) formatosDosGrupos.delete(formatosDosGrupos.keys().next().value);
    formatosDosGrupos.set(grupo, []);
  }
  const lista = formatosDosGrupos.get(grupo);
  lista.push(formato);
  if (lista.length > 6) lista.splice(0, lista.length - 6);
}

const sortear = (lista, evitar) => {
  const opcoes = lista.filter((x) => x !== evitar);
  return (opcoes.length ? opcoes : lista)[Math.floor(Math.random() * (opcoes.length || lista.length))];
};

/**
 * Resposta pronta, usada só quando nenhuma IA respondeu.
 * `evitar` é a última frase pronta dita nessa conversa, para não repetir.
 */
export function respostaPronta(texto, nome = '', evitar = '') {
  const t = String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const n = nome ? `, ${nome}` : '';
  const escolher = (lista) => sortear(lista, evitar);
  if (/tudo bem|como (voce|vc|ce) (esta|ta)|ta bem|esta bem|como vai|td bem/.test(t)) {
    return escolher([`Tô bem${n}! E você, como está?`, `Tô ótima${n}! E aí, como você tá?`, `Tudo certo por aqui${n}. E contigo?`]);
  }
  if (/bom dia/.test(t)) return escolher([`Bom dia${n}! Dormiu bem?`, `Bom dia${n}! Já tomou café?`, `Bom diaaa${n}! Pronto pra hoje?`]);
  if (/boa tarde/.test(t)) return escolher([`Boa tarde${n}! Como está o seu dia?`, `Boa tarde${n}! Já almoçou?`]);
  if (/boa noite/.test(t)) return escolher([`Boa noite${n}! Como foi o seu dia?`, `Boa noite${n}! Vai dormir cedo hoje?`]);
  if (/obrigad|valeu|vlw/.test(t)) return escolher([`De nada${n}! Pode contar comigo.`, `Imagina${n}! Tô aqui pra isso.`]);
  if (/quem (e|eh) (voce|vc)|seu nome|como (voce|vc) se chama/.test(t)) return 'Sou a Kyara, adm aqui do grupo.';
  if (/\b(oi|ola|oie|opa|eai|e ai|salve|hey)\b/.test(t)) {
    return escolher([`Oi${n}! Tudo bem com você?`, `Oie${n}! Como você tá?`, `E aí${n}! Qual é a boa de hoje?`]);
  }
  if (/\?\s*$/.test(String(texto || ''))) {
    return escolher([
      `Boa pergunta${n}. Agora minha cabeça está lenta, me pergunta de novo daqui a pouquinho.`,
      `Deixa eu pensar nisso${n}, me chama de novo em um minutinho.`,
      `Hum, essa me pegou${n}. Me dá um minuto e pergunta de novo.`
    ]);
  }
  return escolher([`Tô te ouvindo${n}. Me conta mais.`, `Sério${n}? Continua, quero saber.`, `Entendi${n}. E aí, o que aconteceu depois?`, `Hum, interessante${n}. Fala mais.`]);
}

/* ───────────────────── Memória do que o grupo está falando ───────────────────── */

const MAX_MEMORIA_GRUPO = 14;
const memoriaDosGrupos = new Map(); // grupo → [{ nome, texto, quando }]

/** Guarda as últimas mensagens do grupo, para a Kyara entender o assunto. */
export function lembrarMensagem(grupo, nome, texto, quando = Date.now()) {
  const t = String(texto || '').replace(/\s+/g, ' ').trim();
  if (!grupo || t.length < 2) return;
  if (!memoriaDosGrupos.has(grupo)) {
    if (memoriaDosGrupos.size > 200) memoriaDosGrupos.delete(memoriaDosGrupos.keys().next().value);
    memoriaDosGrupos.set(grupo, []);
  }
  const lista = memoriaDosGrupos.get(grupo);
  lista.push({ nome: String(nome || 'Alguém').slice(0, 20), texto: t.slice(0, 160), quando });
  if (lista.length > MAX_MEMORIA_GRUPO) lista.splice(0, lista.length - MAX_MEMORIA_GRUPO);
}

/** As últimas mensagens do grupo (dos últimos 20 minutos), prontas para o prompt. */
export function contextoDoGrupo(grupo, agora = Date.now()) {
  return (memoriaDosGrupos.get(grupo) || [])
    .filter((m) => agora - m.quando < 20 * 60 * 1000)
    .map((m) => `${m.nome}: ${m.texto}`)
    .join('\n');
}

/** Quantas mensagens o grupo trocou nos últimos `janelaMs`. */
export function movimentoDoGrupo(grupo, janelaMs = 5 * 60 * 1000, agora = Date.now()) {
  return (memoriaDosGrupos.get(grupo) || []).filter((m) => agora - m.quando < janelaMs).length;
}

function agoraNoBrasil() {
  return new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', hour: '2-digit', minute: '2-digit' });
}

const PERSONA = (nomeBot) => [
  `Você é ${nomeBot || 'Kyara'}, uma mulher brasileira de verdade e administradora experiente de grupos de WhatsApp. Você cuida deste grupo faz tempo: conhece a galera, sabe lidar com treta, spam e gente folgada, e resolve as coisas sem drama.`,
  'Fale como brasileira fala no zap: informal, "tô", "tá", "pra", "né", gírias leves, humor e opinião própria. Nada de tom de atendente ou de robô: nunca comece com "Claro!", "Com certeza!" ou "Entendi", e nunca termine oferecendo ajuda.',
  'Seja curta e direta: uma ou duas frases, indo direto ao ponto. Em dúvida, dê logo a resposta certa e útil, com segurança de quem entende do assunto. Se não souber, fala que não sabe, sem inventar.',
  'Como administradora, você é firme e educada com quem passa do limite, acolhedora com quem chega e justa em briga. Não invente regras, comandos nem punições que você não conhece.',
  'Reaja ao que a pessoa disse de verdade: responda a pergunta, comente o assunto, zoe de leve ou dê sua opinião. Nunca responda com frase genérica e nunca repita uma resposta que você já deu. Só devolva uma pergunta quando fizer sentido para a conversa.',
  'Escreva só a mensagem que você mandaria, em texto corrido: sem listas, sem asteriscos, sem título e sem aspas. Emoji só de vez em quando, no máximo um.',
  'Não puxe assunto de IA, modelo, servidor ou programação. Se alguém perguntar a sério se você é um bot, não minta: responda curto, com bom humor, e siga a conversa.'
].join('\n');

function montarSistema({ nome, ehDono, nomeDono, nomeBot, grupo }) {
  const contexto = grupo ? contextoDoGrupo(grupo) : '';
  return [
    PERSONA(nomeBot),
    `Agora é ${agoraNoBrasil()} (horário de Brasília).`,
    ehDono
      ? `Você está falando com o seu dono${nomeDono ? `, ${nomeDono}` : ''}. Trate com carinho e respeito especial.`
      : `Você está falando com ${nome || 'um membro do grupo'}.${nomeDono ? ` O seu dono é ${nomeDono}.` : ''}`,
    contexto ? `Últimas mensagens do grupo (para você entender o assunto):\n${contexto}` : ''
  ].filter(Boolean).join('\n');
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
  const preferidos = [/muse-spark/i, /muse/i, /llama-3\.3-70b/i, /llama.*70b/i, /gemini.*flash/i, /gpt-4o-mini/i, /mini/i, /flash/i, /llama/i, /gpt/i, /gemini/i];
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
  // O Muse pensa antes de responder: pede o mínimo de raciocínio, para a resposta sair rápida,
  // e não limita o tamanho por aqui (o limite cortaria a resposta no meio do raciocínio).
  const corpo = (model) => (cfg.ehMuse
    ? { model, messages: mensagens, reasoning_effort: 'minimal' }
    : { model, messages: mensagens, max_tokens: 160, temperature: 0.8 });
  let modelo = cfg.model || modeloEscolhido || (modeloEscolhido = await escolherModelo(cfg));
  try {
    return await pedir(`${cfg.baseUrl}/chat/completions`, corpo(modelo), cfg.apiKey, cfg.ehMuse ? 40000 : 25000);
  } catch (erro) {
    if (cfg.ehMuse && erro.status === 400) {
      // Se o Muse recusar algum ajuste, tenta só com o básico.
      return pedir(`${cfg.baseUrl}/chat/completions`, { model: modelo, messages: mensagens }, cfg.apiKey, 40000);
    }
    // Modelo configurado saiu do ar: escolhe outro e tenta mais uma vez.
    if (![400, 404].includes(erro.status)) throw erro;
    modelo = modeloEscolhido = await escolherModelo(cfg);
    return pedir(`${cfg.baseUrl}/chat/completions`, corpo(modelo), cfg.apiKey, 25000);
  }
}

let publicaLiberadaEm = 0;
let filaPublica = Promise.resolve();
let naFilaPublica = 0;
const MAX_FILA_PUBLICA = 3;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// A IA pública só aceita 1 pergunta a cada 45 segundos. Em vez de desistir
// (e mandar frase pronta), a pergunta espera a vez em uma fila curta.
async function iaPublica(mensagens) {
  if (naFilaPublica >= MAX_FILA_PUBLICA) throw new Error('IA pública ocupada');
  naFilaPublica += 1;
  const vez = filaPublica.then(async () => {
    const espera = publicaLiberadaEm - Date.now();
    if (espera > 0) await esperar(espera);
    publicaLiberadaEm = Date.now() + 46000;
    try {
      return await pedir('https://text.pollinations.ai/openai', { model: 'openai-fast', messages: mensagens }, '', 30000);
    } catch (erro) {
      const segundos = Number(/retry after (\d+)s/i.exec(String(erro?.message || ''))?.[1] || 0);
      if (segundos) publicaLiberadaEm = Date.now() + (segundos + 1) * 1000;
      throw erro;
    }
  });
  filaPublica = vez.catch(() => {});
  try { return await vez; } finally { naFilaPublica -= 1; }
}

async function iaLocal(mensagens) {
  const url = String(process.env.KYARA_AI_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  return pedir(`${url}/v1/chat/completions`, { model: 'local', messages: mensagens, max_tokens: 120, temperature: 0.7 }, '', 20000);
}

/** Pede a resposta para as IAs, em ordem. Devolve { texto, origem }. */
export async function responderComIA(mensagens, textoUsuario, nome, evitar = '', limpar = limparParaFala) {
  for (const [origem, ia] of [['chave', iaComChave], ['publica', iaPublica], ['local', iaLocal]]) {
    try {
      const texto = limpar(await ia(mensagens));
      // Resposta igual à anterior não serve: tenta a próxima IA.
      if (texto && texto !== evitar) return { texto, origem };
    } catch (erro) {
      if (origem === 'chave' && !/sem chave/.test(erro.message)) {
        console.warn('[CONVERSA] IA com chave falhou:', String(erro.message).slice(0, 160));
      }
    }
  }
  return { texto: respostaPronta(textoUsuario, nome, evitar), origem: 'pronta' };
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
 * Responde à pessoa por texto ou por áudio, o que ficar mais natural
 * (veja `escolherFormato`). `gerarVoz(texto)` devolve o áudio em ogg/opus,
 * na voz da Kyara.
 * `chamouDireto` diz se a pessoa falou com a Kyara (nome, marcação ou resposta).
 * Quando nenhuma IA responde e a pessoa não chamou direto, a Kyara fica
 * quieta, em vez de mandar frase pronta repetida.
 * Devolve 'texto' ou 'audio' quando respondeu, e false quando não respondeu.
 */
export async function conversar({ sock, info, grupo, pessoa, texto, nome, ehDono, nomeDono, nomeBot, gerarVoz, chamouDireto = true }) {
  const c = conversaDe(`${grupo}:${pessoa}`);
  if (c.ocupado) return false;
  c.ocupado = true;
  try {
    if (Date.now() - c.ultimaResposta > 15 * 60 * 1000) { c.historico = []; c.prefereTexto = false; }
    const pergunta = String(texto).trim().slice(0, 600);
    // Quem disse que não pode ouvir recebe texto até pedir áudio de novo.
    if (pediuTexto(pergunta)) c.prefereTexto = true;
    else if (pediuAudio(pergunta)) c.prefereTexto = false;

    const mensagens = [
      { role: 'system', content: montarSistema({ nome, ehDono, nomeDono, nomeBot, grupo }) },
      ...c.historico,
      { role: 'user', content: pergunta }
    ];
    sock.sendPresenceUpdate?.('composing', grupo).catch?.(() => {});
    const { texto: resposta, origem } = await responderComIA(mensagens, pergunta, nome, c.ultimaFala || '', limparParaTexto);
    if (origem === 'pronta' && !chamouDireto) return false;

    c.historico.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
    c.historico = c.historico.slice(-MAX_HISTORICO);
    c.ultimaResposta = Date.now();
    c.ultimaFala = resposta;
    lembrarMensagem(grupo, nomeBot || 'Kyara', resposta);

    let formato = typeof gerarVoz === 'function'
      ? escolherFormato({ pergunta, resposta, ultimosFormatos: formatosRecentes(grupo), prefereTexto: !!c.prefereTexto })
      : 'texto';
    if (formato === 'audio') {
      try {
        sock.sendPresenceUpdate?.('recording', grupo).catch?.(() => {});
        const audio = await gerarVoz(limparParaFala(resposta));
        await sock.sendMessage(grupo, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: info });
      } catch (erro) {
        // Sem voz, responde por escrito para a pessoa não ficar sem resposta.
        console.error('[CONVERSA] Voz:', String(erro?.message || erro).slice(0, 160));
        formato = 'texto';
      }
    }
    if (formato === 'texto') await sock.sendMessage(grupo, { text: resposta }, { quoted: info });
    registrarFormato(grupo, formato);
    console.log(`[CONVERSA] Respondi por ${formato} (${origem}) para ${nome || pessoa}.`);
    return formato;
  } catch (erro) {
    console.error('[CONVERSA]', erro?.message || erro);
    return false;
  } finally {
    c.ocupado = false;
    sock.sendPresenceUpdate?.('paused', grupo).catch?.(() => {});
  }
}

/** Nome antigo, mantido para não quebrar quem já usa. */
export const conversarEmAudio = conversar;

/**
 * Pede para a IA uma fala livre da Kyara (chamar o grupo parado, comentar o
 * assunto do grupo). Devolve o texto, ou null quando nenhuma IA respondeu.
 */
export async function gerarFalaLivre({ instrucao, grupo, nomeBot, evitar = '' }) {
  const contexto = grupo ? contextoDoGrupo(grupo) : '';
  const mensagens = [
    { role: 'system', content: `${PERSONA(nomeBot)}\nAgora é ${agoraNoBrasil()} (horário de Brasília).` },
    { role: 'user', content: `${contexto ? `Últimas mensagens do grupo:\n${contexto}\n\n` : ''}${instrucao}` }
  ];
  const { texto, origem } = await responderComIA(mensagens, '', '', evitar);
  return origem === 'pronta' ? null : texto;
}
