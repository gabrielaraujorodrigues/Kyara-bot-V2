/*
 * =========================================================
 * 🛡️ KYARA • PROTEÇÃO ANTI-BAN
 * =========================================================
 *
 * Em hospedagens rápidas o bot responde quase instantaneamente
 * e em rajadas, o que o WhatsApp interpreta como automação.
 *
 * Este módulo controla o ritmo de TODOS os envios do bot,
 * não importa a velocidade da máquina:
 *
 *  • intervalo mínimo (aleatório) entre dois envios quaisquer;
 *  • intervalo mínimo (aleatório) entre dois envios no mesmo chat;
 *  • teto de mensagens por minuto (geral e por chat);
 *  • "digitando..." enquanto a resposta aguarda a vez.
 *
 * Os valores ficam em config/anti-ban.json e podem ser
 * alterados sem mexer no código (o arquivo é relido sozinho).
 *
 * Nenhuma proteção garante 100% contra banimento: ela reduz
 * o risco causado por velocidade e volume de envio.
 * =========================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AsyncLocalStorage } from 'node:async_hooks';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const CONFIG_PATH = path.resolve(
  __dirname,
  '../../../../config/anti-ban.json'
);

const PADRAO = Object.freeze({
  ativado: true,
  intervaloGlobalMs: [350, 900],
  intervaloPorChatMs: [1200, 2600],
  maxPorMinuto: 30,
  maxPorMinutoPorChat: 12,
  simularDigitando: true
});

const JANELA_MS = 60_000;
const RELER_CONFIG_MS = 15_000;

let cacheConfig = null;
let cacheConfigEm = 0;

function faixa(valor, padrao) {
  const lista = Array.isArray(valor) ? valor : [valor, valor];
  let min = Number(lista[0]);
  let max = Number(lista[1] ?? lista[0]);

  if (!Number.isFinite(min) || min < 0) min = padrao[0];
  if (!Number.isFinite(max) || max < min) max = Math.max(min, padrao[1]);

  return [min, max];
}

function inteiroPositivo(valor, padrao) {
  const n = Math.floor(Number(valor));
  return Number.isFinite(n) && n >= 1 ? n : padrao;
}

export function normalizarConfig(bruto = {}) {
  const origem = bruto && typeof bruto === 'object' ? bruto : {};

  return {
    ativado: origem.ativado !== false,
    intervaloGlobalMs: faixa(
      origem.intervaloGlobalMs ?? PADRAO.intervaloGlobalMs,
      PADRAO.intervaloGlobalMs
    ),
    intervaloPorChatMs: faixa(
      origem.intervaloPorChatMs ?? PADRAO.intervaloPorChatMs,
      PADRAO.intervaloPorChatMs
    ),
    maxPorMinuto: inteiroPositivo(origem.maxPorMinuto, PADRAO.maxPorMinuto),
    maxPorMinutoPorChat: inteiroPositivo(
      origem.maxPorMinutoPorChat,
      PADRAO.maxPorMinutoPorChat
    ),
    simularDigitando: origem.simularDigitando !== false
  };
}

export function lerConfigAntiBan() {
  const agora = Date.now();

  if (cacheConfig && agora - cacheConfigEm < RELER_CONFIG_MS) {
    return cacheConfig;
  }

  let bruto = {};

  try {
    bruto = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    bruto = {};
  }

  cacheConfig = normalizarConfig(bruto);
  cacheConfigEm = agora;

  return cacheConfig;
}

function sortear([min, max], aleatorio) {
  return Math.round(min + (max - min) * aleatorio());
}

/*
 * Aplica o teto por minuto: devolve o horário mais cedo em que
 * um novo envio cabe sem passar de `limite` envios em 60s.
 */
function respeitarJanela(horarios, quando, limite) {
  while (horarios.length && horarios[0] <= quando - JANELA_MS) {
    horarios.shift();
  }

  if (horarios.length >= limite) {
    quando = Math.max(
      quando,
      horarios[horarios.length - limite] + JANELA_MS + 1
    );

    while (horarios.length && horarios[0] <= quando - JANELA_MS) {
      horarios.shift();
    }
  }

  return quando;
}

/*
 * Agenda de envios. Não usa relógio de parede para esperar:
 * só calcula QUANDO cada envio pode sair. Assim é testável.
 */
export function criarAgenda({
  obterConfig = lerConfigAntiBan,
  aleatorio = Math.random
} = {}) {
  let proximoGlobal = 0;
  const proximoPorChat = new Map();
  const janelaGlobal = [];
  const janelaPorChat = new Map();

  function limpar(agora) {
    if (proximoPorChat.size < 2000) return;

    for (const [jid, quando] of proximoPorChat) {
      if (quando < agora - JANELA_MS) {
        proximoPorChat.delete(jid);
        janelaPorChat.delete(jid);
      }
    }
  }

  /*
   * Retorna quantos ms o envio precisa aguardar a partir de `agora`.
   * `leve` = reação, apagar ou editar: não segura o intervalo do chat.
   */
  function reservar(jid, { leve = false, agora = Date.now() } = {}) {
    const cfg = obterConfig();

    if (!cfg.ativado) return 0;

    const chave = String(jid || '');
    let quando = Math.max(agora, proximoGlobal);

    if (!leve) {
      quando = Math.max(quando, proximoPorChat.get(chave) || 0);
    }

    quando = respeitarJanela(janelaGlobal, quando, cfg.maxPorMinuto);

    let doChat = janelaPorChat.get(chave);

    if (!doChat) {
      doChat = [];
      janelaPorChat.set(chave, doChat);
    }

    const antes = quando;
    quando = respeitarJanela(doChat, quando, cfg.maxPorMinutoPorChat);

    if (quando !== antes) {
      quando = respeitarJanela(janelaGlobal, quando, cfg.maxPorMinuto);
    }

    janelaGlobal.push(quando);
    doChat.push(quando);

    proximoGlobal = quando + sortear(cfg.intervaloGlobalMs, aleatorio);

    if (!leve) {
      proximoPorChat.set(
        chave,
        quando + sortear(cfg.intervaloPorChatMs, aleatorio)
      );
    }

    limpar(agora);

    return quando - agora;
  }

  return { reservar };
}

/* Uma agenda por número de bot: sobrevive a reconexões. */
const agendas = new Map();
const dentroDoEnvio = new AsyncLocalStorage();

function agendaDe(nome) {
  if (!agendas.has(nome)) {
    agendas.set(nome, criarAgenda());
  }

  return agendas.get(nome);
}

const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function envioLeve(conteudo) {
  return Boolean(
    conteudo &&
      typeof conteudo === 'object' &&
      (conteudo.react || conteudo.delete || conteudo.edit)
  );
}

function temTexto(conteudo) {
  return Boolean(
    conteudo &&
      typeof conteudo === 'object' &&
      (typeof conteudo.text === 'string' ||
        typeof conteudo.caption === 'string')
  );
}

function chatComum(jid) {
  const alvo = String(jid || '');

  return (
    alvo.endsWith('@s.whatsapp.net') ||
    alvo.endsWith('@g.us') ||
    alvo.endsWith('@lid')
  );
}

/*
 * Instala a proteção em um socket do Baileys.
 * Deve ser chamada logo após o makeWASocket, antes dos outros
 * wrappers, para controlar o envio real.
 */
export function instalarAntiBan(sock, nome = 'principal') {
  if (!sock || sock.__kyaraAntiBan) return sock;

  const agenda = agendaDe(nome);

  async function aguardarVez(jid, conteudo) {
    const espera = agenda.reservar(jid, { leve: envioLeve(conteudo) });

    if (espera <= 0) return;

    if (
      espera >= 400 &&
      lerConfigAntiBan().simularDigitando &&
      temTexto(conteudo) &&
      chatComum(jid) &&
      typeof sock.sendPresenceUpdate === 'function'
    ) {
      Promise.resolve()
        .then(() => sock.sendPresenceUpdate('composing', jid))
        .catch(() => {});
    }

    await esperar(espera);
  }

  if (typeof sock.sendMessage === 'function') {
    const enviarOriginal = sock.sendMessage.bind(sock);

    sock.sendMessage = async (jid, conteudo, opcoes) => {
      await aguardarVez(jid, conteudo);

      /* O sendMessage chama relayMessage por dentro: não espera 2x. */
      return dentroDoEnvio.run(true, () =>
        enviarOriginal(jid, conteudo, opcoes)
      );
    };
  }

  if (typeof sock.relayMessage === 'function') {
    const relayOriginal = sock.relayMessage.bind(sock);

    sock.relayMessage = async (jid, mensagem, opcoes) => {
      if (!dentroDoEnvio.getStore()) {
        await aguardarVez(jid, null);
      }

      return dentroDoEnvio.run(true, () =>
        relayOriginal(jid, mensagem, opcoes)
      );
    };
  }

  sock.__kyaraAntiBan = true;

  return sock;
}

export function resumoAntiBan() {
  const cfg = lerConfigAntiBan();

  if (!cfg.ativado) return 'Anti-ban • DESATIVADO';

  return (
    `Anti-ban • ${cfg.maxPorMinuto} msgs/min • ` +
    `${cfg.intervaloPorChatMs[0]}-${cfg.intervaloPorChatMs[1]}ms por chat`
  );
}

export default instalarAntiBan;
