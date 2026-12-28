# ⚡ Play: responde mais rápido e nunca fica calado

- Música chega em poucos segundos mesmo quando o YouTube bloqueia a hospedagem: o SoundCloud larga junto com o YouTube e o bot espera no máximo 10 segundos pelo YouTube.
- Se nada baixar, o bot avisa em menos de um minuto.
- Na busca do SoundCloud, a gravação original vem antes de remix e cover. Se só houver outra versão, ela é enviada.
- Menos reações por pedido, para a música não esperar na fila do anti-ban.

---

# 🛡️ Moderação com IA nas mensagens do grupo

A Kyara agora analisa o contexto da conversa para achar infração de verdade:

- chamar membro para o privado (PV) ou pedir contato;
- divulgar outro grupo, canal ou comunidade;
- link suspeito;
- conversa maliciosa (golpe, assédio, ameaça, pedido de fotos, senha ou dados).

**Antes de punir, a IA confere se é só brincadeira.** Regras que não dependem da IA:

- administrador e dono nunca são avisados nem removidos;
- mensagem dirigida a um administrador (resposta ou marcação) nunca remove, no máximo avisa;
- brincadeira entre membros não é punida;
- se nenhuma IA responder, este módulo não pune ninguém. Link e anúncio de venda continuam caindo na regra fixa do anti-spam, como antes.

**Infração real de membro comum:** leve → apaga a mensagem e dá um aviso natural; se repetir em até 24h, remove. Grave (golpe, link malicioso, assédio, ameaça) → remove direto. Se a Kyara não for administradora, ela só avisa.

**O que mudou no anti-spam:** com a moderação ligada, link e venda passam primeiro pela IA. Link normal dentro do assunto pode ser liberado. Com a moderação desligada, tudo volta a ser como antes (qualquer link remove).

**Comandos (admins):** `moderacao on` • `moderacao off` • `moderacao aviso` (só avisa, nunca remove) • `moderacao remover` (avisa e remove). Vem ligada.

**Ajustar:** `REGRAS_MODERACAO`, em `dados/src/features/kyaraModeracaoIA.js` (quantos avisos antes de remover, validade do aviso).

**Importante:** a análise usa a mesma IA da conversa. Sem chave em `dados/config/ia-conversa.json`, a IA pública responde 1 vez a cada 45 segundos, então a análise pode demorar.

Teste: `node --test dados/src/tests/kyaraModeracaoIA.test.mjs`

---

# 💬 Kyara mais humana: administradora de verdade, texto ou áudio

- **Jeito de falar:** nas conversas do grupo a Kyara agora fala como uma mulher brasileira de verdade, administradora experiente: informal, curta, direta e com resposta útil. Sem tom de atendente.
- **Texto ou áudio, sozinha:** ela não responde mais tudo em áudio. A escolha é automática:
  - **Texto** quando pedem ("escreve", "não posso ouvir"), quando a resposta tem link, comando, número ou horário, quando é curtinha, e para nunca mandar 3 áudios seguidos.
  - **Áudio** (na mesma voz de antes) quando pedem ("manda áudio"), e com mais chance em resposta mais longa ou em conversa pessoal (desabafo, saudade). Em resposta comum, cerca de 3 em cada 10 saem em áudio.
  - Quem diz que não pode ouvir recebe só texto até pedir áudio de novo. Se a voz falhar, a resposta sai por escrito.
- **Ajustar:** os números ficam em `REGRAS_FORMATO`, no arquivo `dados/src/features/kyaraConversa.js` (por exemplo, `chanceBase: 0.3`).
- Se alguém perguntar a sério se ela é um bot, ela não nega: responde curto, com humor, e segue a conversa.
- Teste: `node --test dados/src/tests/kyaraFormato.test.mjs`

---

# 🛡️ Proteção anti-ban, dono e Node.js

- **Dono:** Gabriel (`558694029686`). O LID do dono antigo foi removido; mande `/verificardono` para o bot para registrar o seu.
- **Anti-ban:** todos os envios do bot (e dos sub-bots) agora passam por um controle de ritmo, que não depende da velocidade da hospedagem: intervalo aleatório entre mensagens, intervalo maior no mesmo chat, teto de mensagens por minuto e "digitando..." enquanto a resposta aguarda. Os valores ficam em `config/anti-ban.json` (quanto maiores os intervalos, mais seguro e mais lento). Nenhuma proteção garante 100% contra banimento.
- **Node.js:** testado ligando nas versões 21, 22 e 23. Os avisos `EBADENGINE` no `npm install` do Node 21 são só avisos.
- Teste: `node --test dados/src/tests/kyaraAntiBan.test.mjs`

---

# 🌸 Kyara — o que mudou nesta versão

## 1. Conexão (número / QR Code)

O bot caía pouco depois de conectar e pedia o número de novo. Causas corrigidas:

- A sessão era **apagada** em qualquer erro comum de rede (o erro era confundido com "sessão inválida"). Agora ela só é apagada quando o WhatsApp realmente desconecta o aparelho.
- As credenciais só começavam a ser salvas **depois** do código de pareamento. Agora são salvas desde o primeiro instante.
- Um erro logo após conectar abria uma **segunda conexão**, que derrubava a primeira. Agora existe sempre uma conexão só.
- Qualquer erro em um comando derrubava o bot inteiro. Agora o erro é só registrado.
- O número e o método (QR ou código) ficam salvos em `dados/database/conexao.json`. Se o código expirar ou o bot reiniciar, **um novo código aparece sozinho no painel**, sem digitar o número de novo.
- Se o bot parar, ele reinicia sozinho.

**Trocar de número ou começar do zero:** rode `npm run reset` (ou apague a pasta `dados/database/qr-code` e o arquivo `dados/database/conexao.json`) e inicie o bot.

**Opcional:** defina a variável de ambiente `KYARA_NUMBER=5511999999999` no painel para nunca precisar digitar o número.

## 2. Play e vídeo

- `/play nome ou link` → envia a música.
- `/video nome ou link` → envia o vídeo (também funciona `/playvid`, `/ytmp4`, `/ytmp3`).

O bot não depende mais de programas instalados na hospedagem: o `yt-dlp` é baixado sozinho para `dados/bin` e o `ffmpeg` vem pelo `npm install`.

**Quando o YouTube bloqueia a hospedagem** (erro "Sign in to confirm you're not a bot"), o bot não para mais: ele tenta, em ordem, outros caminhos que baixam por servidores de fora.

- Música (`/play`): conversor externo → servidores intermediários → espelho → SoundCloud (procura a mesma música, só faixa completa).
- Vídeo (`/video`): servidores intermediários → espelho (o vídeo é convertido para um formato que o WhatsApp toca). Esses serviços de vídeo são gratuitos e às vezes ficam fora do ar ou com limite de uso.

Depois de um bloqueio, o bot pula o YouTube direto por 30 minutos, para responder mais rápido.

Opcional: para o YouTube voltar a funcionar direto (principalmente para vídeo), exporte os cookies do YouTube (formato Netscape, `cookies.txt`) e coloque o arquivo em `dados/cookies.txt`.

## 3. Menu

Todos os menus mostram agora os mesmos detalhes: data, horário, ping, tempo online, memória e prefixo. Se o menu com botões falhar, o bot envia o menu em texto no lugar.

## 4. Canal, foto e voz do menu

- As respostas do bot não aparecem mais como "encaminhadas do canal", o menu não tem mais os botões de canal e o bot não segue canais sozinho. Para voltar: `"kyaraChannel": { "enabled": true }` no `dados/src/config.json`.
- Foto nova do menu com o nome **KYARA BOT V2**: `dados/midias/menu.jpg` (troque o arquivo para mudar a foto).
- Ao abrir o `/menu`, a Kyara manda um áudio de voz se apresentando: `dados/midias/menu-voz.ogg` (apague o arquivo para desligar).

## 5. Guardiã do grupo (anti-nudez e anti-briga)

As duas proteções já vêm **ligadas em todos os grupos**. O bot precisa ser **administrador** do grupo para apagar mensagens e remover pessoas.

**Anti-nudez** — o bot analisa fotos, figurinhas (inclusive animadas), vídeos/GIFs e mídias de visualização única. Se for conteúdo +18:
1. apaga a mensagem na hora;
2. remove quem enviou (administradores do grupo e o dono do bot não são removidos);
3. manda o áudio da Kyara: `dados/midias/guardiao-nudez.ogg`.

**Anti-briga** — o bot não reage mais a um palavrão solto. Ele só age quando percebe uma **briga de verdade**, dentro de 5 minutos:
- duas pessoas trocando ofensas (uma xinga, a outra devolve);
- duas ou mais pessoas ofendendo várias vezes ao mesmo tempo;
- a mesma pessoa atacando alguém 3 vezes seguidas;
- uma ameaça direta ("vou te bater", "vou te matar"...).

Quando isso acontece, ele marca os envolvidos, manda o aviso em texto e o áudio `dados/midias/guardiao-briga.ogg`. **Quem foi avisado e atacar de novo nos 15 minutos seguintes é removido na hora** (administradores e o dono do bot não são removidos; o bot precisa ser administrador).

Comandos (administradores): `/antinudez on` · `/antinudez off` · `/antibriga on` · `/antibriga off`.

Ajustes: a lista de insultos e o rigor da detecção de nudez (`LIMITES_NUDEZ`) ficam em `dados/src/features/kyaraGuardiao.js`. Para trocar os áudios, substitua os dois arquivos `.ogg`.

A detecção de nudez roda dentro do próprio bot (sem site externo) e usa os pacotes `nsfwjs` e `@tensorflow/tfjs`, instalados pelo `npm install`. Como todo detector automático, pode errar de vez em quando.

## 6. Limpeza

Foram removidos os scripts de correção antigos (`corrigir_*.sh`, `fix_*.sh`, etc.), cópias de backup do código e arquivos de teste. Nada disso era usado pelo bot.

## Como instalar

1. Envie os arquivos para a hospedagem (substituindo os antigos).
2. No painel, coloque como arquivo principal: `dados/src/connect.js` (se o painel só aceitar arquivo na raiz, use `connect.js`).
3. Rode `npm install` (a maioria dos painéis faz isso sozinha).
4. Inicie o bot. `npm start` também abre direto o `connect.js`.

**Conexão sem terminal (hospedagem de bot de Discord):**

- Para conectar por **código de pareamento**, abra `dados/src/config.json` e coloque o número do bot em `"numeroBot"`, só dígitos com DDI e DDD. Exemplo: `"numeroBot": "5511999999999"`. O código aparece no console do painel.
- Se `"numeroBot"` ficar vazio e ninguém responder no console, o bot mostra o **QR Code** no console.
- Depois de conectado, a sessão fica salva e o bot volta sozinho quando a hospedagem reinicia.

O menu antigo de inicialização continua disponível com `npm run painel`.

## Interação do grupo (grupo parado, bom dia, vídeo do dia, respeito)

Já vem ligada em todos os grupos. Administradores desligam ou ligam com `/interacao off` e `/interacao on`.

- **Grupo parado:** depois de 2 horas sem mensagens (entre 9h e 22h), a Kyara manda um áudio marcando todos. No máximo 2 vezes por dia, com 4 horas entre uma e outra, alternando as duas frases.
- **Bom dia:** todo dia às 8h, áudio de bom dia marcando todos.
- **Vídeo para animar:** duas vezes por dia, às 12h e às 19h, um vídeo curto e engraçado do YouTube em visualização única. Se o YouTube bloquear a hospedagem, o bot baixa pelos mesmos caminhos alternativos do `/video`.
- **Respeito:** se alguém xinga a Kyara (respondendo a ela, marcando ela ou escrevendo "kyara"), ela responde em áudio falando o primeiro nome do perfil da pessoa, ou "usuário" quando o perfil não tem nome.

Os áudios fixos já vêm gravados em `dados/midias/interacao/` (`parado-0.ogg`, `parado-1.ogg`, `bom-dia.ogg`, `desrespeito-usuario.ogg`). Para trocar, substitua os arquivos. A fala com o nome da pessoa é gerada na hora, com a voz afinada no estilo anime, e não precisa de chave nenhuma.

## Apresentação obrigatória de quem entra

Já vem ligada em todos os grupos. Administradores desligam ou ligam com `/apresentacao off` e `/apresentacao on`. O bot precisa ser **administrador** para remover.

1. Quando pessoas entram (por link ou quando você aceita os pedidos), a Kyara espera 20 segundos para juntar todo mundo, marca todas e manda o texto e o áudio `dados/midias/interacao/apresentacao.ogg`: idade, foto em visualização única e cidade, com prazo de **10 minutos**.
2. Conta como apresentado quem, nesse prazo, mandar **uma foto** (visualização única ou normal) **e a idade** escrita (na legenda ou em outra mensagem). A Kyara reage com ✅ quando a apresentação fica completa. A cidade não tem como ser conferida automaticamente.
3. Quando o prazo acaba, quem entrou e não se apresentou é removido. Quem se apresentou fica. Administradores nunca são removidos.

## Play mais rápido

- O download começa no mesmo instante em que o cartão da música é enviado (antes esperava o cartão).
- O YouTube é baixado em pedaços paralelos, o que evita a lentidão proposital dele.
- O caminho que funcionou por último é tentado primeiro nos 30 minutos seguintes, em vez de repetir os que falharam.

---

# 🌸 Correções desta versão (apresentação, bom dia, vídeo, play, anti-spam e conversa por IA)

## Apresentação de quem entra

**O que estava errado:** o WhatsApp não entrega o conteúdo de fotos em visualização única para bots (aparelhos conectados). A mensagem chegava vazia, o bot ignorava e a pessoa era removida mesmo tendo se apresentado.

**Como ficou:**

- A Kyara agora percebe que a foto em visualização única foi enviada e **só isso já basta**: a pessoa fica apresentada e não é removida, sem precisar escrever nada (o bot não consegue abrir esse tipo de foto; isso é uma limitação do WhatsApp).
- Em **foto normal**, a Kyara abre a imagem e lê a legenda:
  - foto de **pessoa** → vale;
  - **anime/desenho** → apaga a foto e remove a pessoa na hora;
  - **outra coisa** (paisagem, objeto, bicho) → não vale; ela avisa e a pessoa pode mandar outra foto antes do prazo.
- Com foto normal, a apresentação só fica completa com **foto + nome + idade + cidade**. A Kyara avisa o que está faltando e confirma com ✅ quando termina.
- Se o detector falhar por algum motivo, a foto é aceita: ninguém é removido por erro do bot.
- Não dá para saber se a foto de uma pessoa real foi tirada da internet.

Para mudar o comportamento da visualização única, edite `VISU_UNICA_FECHADA` em `dados/src/features/kyaraApresentacao.js` (`'pedir-texto'`, `'aceitar'` ou `'foto-normal'`). O rigor do detector fica em `LIMITES_FOTO`, em `dados/src/features/kyaraVisao.js`.

## Bom dia e vídeo do dia

**O que estava errado:** a agenda só começava depois que alguém mandava mensagem em um grupo, e só valia para grupos que já tinham conversado desde que o bot ligou. Se a hospedagem reiniciasse de madrugada, o bom dia das 8h não saía.

**Como ficou:**

- A agenda começa assim que o WhatsApp conecta e vale para **todos os grupos** em que o bot está.
- Se o bot estiver desligado na hora certa, ele envia ao voltar: bom dia até antes das 11h, cada vídeo até 3 horas depois do horário (12h e 19h).
- Se o envio falhar, ele tenta de novo depois de 10 minutos (até 4 vezes).
- O vídeo agora vai como vídeo normal (antes era visualização única) e a busca tem um caminho de reserva.

## Play mais rápido

Antes os caminhos de download eram tentados um depois do outro (o bot só passava para o próximo quando o anterior desistia). Agora eles **disputam uma corrida**: largam com 5 segundos de diferença, o primeiro que terminar é enviado e os outros são cancelados. O áudio do YouTube também não é mais convertido para MP3 (só reempacotado, o que leva menos de um segundo).

Quando o YouTube bloqueia a hospedagem, a música vem do SoundCloud em no máximo ~25 segundos (pode ser outra gravação da mesma música).

## Anti-spam automático

Já vem ligado em todos os grupos, sem comando. Administradores e o dono não são afetados.

- **Qualquer link** remove quem mandou: link normal, escondido com caracteres invisíveis, em enquete, convite de grupo ou anúncio embutido. Links de música/vídeo dentro de comandos do bot (`/play https://youtu.be/...`) continuam liberados.
- **Venda e golpe** ("estou vendendo...", "notas falsas", "cartão clonado"...), inclusive em enquete.
- Mesmo quando a mensagem não pode ser apagada, quem mandou é removido (o bot precisa ser administrador).

Desligar/ligar: `/antispam off` e `/antispam on`. As listas ficam em `dados/src/features/kyaraAntiSpam.js`.

## Conversa por IA em áudio

Quando alguém escreve "bot" ou "kyara" na mensagem, marca a Kyara ou responde a ela, ela responde em **áudio**. A conversa continua por 2 minutos sem precisar chamar de novo. O dono também pode conversar (ela sabe quem é o dono).

Desligar/ligar: `/conversa off` e `/conversa on`.

**Para a Kyara responder qualquer assunto, coloque uma chave de IA** em `dados/config/ia-conversa.json`:

```json
{ "apiKey": "SUA_CHAVE_AQUI", "baseUrl": "https://api.groq.com/openai/v1", "model": "" }
```

Serve qualquer serviço compatível com a OpenAI (Groq tem plano gratuito). Com `"model"` vazio, o bot escolhe um modelo sozinho. Sem chave, a Kyara usa respostas prontas simples ("Tô bem! E você, como está?").

## Instalação

Envie os arquivos, rode `npm install` (há um pacote novo: `@tensorflow-models/coco-ssd`) e reinicie o bot.

---

# 🌸 Atualização: figurinhas, conversa, TikTok, sextou e desafio mortal

## Figurinhas

**O que estava errado:** a figurinha de vídeo (e o `/attp`) usava uma opção do conversor de vídeo que não existe mais nas versões novas, então o comando sempre dava erro. Em hospedagens sem o conversor instalado, a figurinha também falhava.

**Como ficou:** `/s`, `/sticker`, `/fig`, `/st`, `/stk` fazem figurinha normal (de foto) e figurinha animada (de vídeo ou GIF de até 9,9 segundos). O bot usa o conversor que ele mesmo instala, vai reduzindo a qualidade até caber no limite do WhatsApp e, se o conversor de imagem falhar, usa o de vídeo no lugar. O `/attp` voltou a sair animado.

## Apresentação com foto normal

Foto normal + **nome, idade e cidade** (na legenda ou em outra mensagem) conclui a apresentação: a Kyara reage com ✅ e confirma. Duas mudanças para isso funcionar sempre:

- a conferência agora acontece antes de qualquer outro filtro do bot (antes, alguns filtros podiam pular a mensagem);
- o detector de pessoa ficou menos rígido (`LIMITES_FOTO.pessoa` em `dados/src/features/kyaraVisao.js` foi de 0.5 para 0.35), para não recusar foto de verdade tirada de longe ou no espelho.

A foto em visualização única continua valendo sozinha.

## Conversa do grupo

**O que estava errado:** a IA gratuita só aceita 1 pergunta a cada 45 segundos. Todas as outras recebiam a mesma frase pronta ("Tô te ouvindo. Me conta mais."), por isso os áudios repetidos.

**Como ficou:**

- As perguntas esperam a vez em uma fila curta, em vez de receber frase pronta.
- A Kyara lê as últimas mensagens do grupo para entender o assunto e responde como uma pessoa do grupo.
- Ela não repete a resposta anterior e não se mete quando a pessoa está respondendo ou marcando outra pessoa.
- Quando o grupo está animado, ela entra sozinha na conversa de vez em quando (no máximo 1 vez a cada 40 minutos).
- O chamado de grupo parado agora é uma frase nova a cada vez (criada pela IA) ou, sem IA, uma de 10 frases sem repetir as últimas.

**Para a conversa ficar rápida e sem fila, coloque uma chave de IA** em `dados/config/ia-conversa.json` (a da Groq é gratuita). Sem chave, cada resposta pode demorar até 45 segundos quando várias pessoas falam ao mesmo tempo.

## Voz

Todas as respostas em áudio da Kyara nos grupos (conversa, entrada na conversa, chamado de grupo parado, aviso de desrespeito, aviso de link e o comando `ler`) saem agora de um lugar só: `dados/src/funcs/tts/voz-kyara.js`. É a mesma voz do áudio do menu: feminina, jovem e aguda (nota média por volta de 290 Hz).

- Com a chave `GRADIUM_API_KEY`, a voz principal gera a fala e o bot afina sozinho para o tom do menu. Sem chave, ou se ela falhar, entra a voz de reserva, já no mesmo tom.
- Antes de virar áudio, o texto passa por um filtro (`dados/src/funcs/tts/preparar-texto.js`):
  - risada escrita (`kkkk`, `haha`, `rsrs`, `huehue`) vira pausa no meio da frase, ou uma interjeição curta no começo, no fim ou sozinha (`hehe`, `haha`, `ai ai, haha`), para a voz não soletrar letras repetidas;
  - emojis, carinhas, enfeites, links, marcações e símbolos saem do texto;
  - abreviações (`vc`, `tb`, `pq`, `mds`) viram palavras e letras esticadas (`oiiiii`) são encurtadas.
- Mensagem sem nada para falar (só emojis) não vira áudio: a conversa responde por escrito.
- Para trocar o que a voz diz no lugar da risada, edite `RISADAS_FALADAS` em `preparar-texto.js`.
- Ajustes opcionais no `.env`: `KYARA_VOZ_TOM_HZ` (nota média, padrão 290), `KYARA_VOZ_TOM` (tom da voz de reserva, padrão 1.2), `KYARA_VOZ_RITMO` (padrão 0.98), `KYARA_VOZ_BRILHO` (reforço de agudos, padrão 2; 0 desliga).
- Os áudios gravados (`menu-voz.ogg` e os de `dados/midias/interacao/`) continuam os mesmos. Para trocar qualquer um, substitua o arquivo.
- Teste do filtro: `node --test dados/src/tests/kyaraVoz.test.mjs`.

## Vídeos do TikTok

Os dois vídeos do dia (12h e 19h) agora vêm do TikTok, dos perfis listados em `dados/config/tiktok-perfis.json` (edite a lista para trocar). O bot escolhe um vídeo curto entre os mais vistos, não repete os últimos 200 e converte para o formato que o WhatsApp toca. Se o TikTok falhar, usa os Shorts do YouTube como antes.

## Sextou

Na sexta-feira, às 8h, a Kyara manda o áudio "Sextou, membros! Vamos tomar uma hoje? Fiquem bem, tenham um bom dia, gente!" marcando todos, **no lugar** do bom dia.

## ☠️ Desafio mortal

Já vem ligado. O bot precisa ser **administrador**.

- **Todo dia às 20h** a Kyara manda o áudio "Começou o desafio mortal! Preparados? Vamos lá!", marca 5 pessoas sorteadas (membros e administradores) e abre inscrições por 3 minutos. **Só joga quem digitar `entrar`** (ninguém é removido por estar dormindo). Quem não foi sorteado também pode entrar.
- A cada rodada sai uma pergunta ou brincadeira (pergunta de conhecimentos, conta rápida, palavra embaralhada ou digitar mais rápido). O primeiro que acerta se salva. **O último que sobrar é removido.**
- Se ninguém acertar duas perguntas seguidas, a Kyara decide no sorteio.
- Com menos de 2 jogadores, o desafio é cancelado e ninguém sai.
- **Duelo:** `/desafiomortal @pessoa`. Se a pessoa digitar `aceito`, os dois disputam e quem perder é removido. Se recusar ou não responder em 2 minutos, nada acontece.
- `/desafiomortal agora` (admins) lança o desafio do grupo na hora. `/desafiomortal on` e `/desafiomortal off` ligam e desligam.
- O criador do grupo, o dono do bot e a própria Kyara nunca são removidos. Administradores comuns que perderem são removidos.

Tempos e quantidade de sorteados ficam em `REGRAS_DESAFIO`, em `dados/src/features/kyaraDesafioMortal.js`. O horário fica em `HORA_DESAFIO`, em `dados/src/features/kyaraInteracao.js`.

## Foto do menu

`dados/midias/menu.jpg` foi trocada pela arte nova (KYARA BOT V3).

## 🔊 Figurinha com áudio (novidade do WhatsApp)

Comando `/figaudio` (também `/figsom`, `/ssom`, `/saudio`):

- Responda a um **vídeo** com `/figaudio` → figurinha animada com o som do vídeo (os primeiros 5 segundos).
- Responda a um **áudio** mandando uma foto com `/figaudio` na legenda → figurinha com aquele áudio.
- Responda a uma **foto** ou **figurinha** com `/figaudio` e depois mande ou grave o áudio em até 2 minutos (até 10 segundos de som).

Para isso a biblioteca do WhatsApp do bot (`baileys`) foi atualizada de `7.0.0-rc14` para `7.3.0`, a primeira versão que envia figurinha com som. **Se o bot tiver problema para conectar depois da atualização**, volte para a versão anterior com `npm install baileys@7.0.0-rc14` e reinicie: tudo continua funcionando, menos o `/figaudio`, que avisa que precisa da versão nova.

## Muse (IA da Meta) na conversa

O bot já vem apontado para o Muse (`muse-spark-1.3`). Falta só a chave, que é da sua conta:

1. Entre em https://dev.meta.ai, abra a aba de chaves e crie uma (ela começa com `LLM_`).
2. Cole a chave em `"apiKey"`, no arquivo `dados/config/ia-conversa.json` da hospedagem (ou crie a variável de ambiente `MODEL_API_KEY`). **Não coloque a chave no GitHub**: o repositório é público.
3. Reinicie o bot.

O Muse é cobrado por uso na sua conta da Meta. Sem chave, a Kyara continua com a IA gratuita (1 resposta a cada 45 segundos).

## Instalação

Envie os arquivos, rode `npm install` (a biblioteca do WhatsApp foi atualizada) e reinicie o bot.

## Atualizar pela hospedagem sem Git (enviar ZIP e extrair)

1. Envie o ZIP do projeto para a hospedagem e extraia **por cima** da pasta antiga (não apague a pasta antes, para não perder a conexão do WhatsApp nem os dados dos grupos).
2. Confira que `connect.js`, `package.json` e a pasta `dados` ficaram direto na pasta principal, e não dentro de uma subpasta. O ZIP baixado pelo botão **Download ZIP** do GitHub cria a subpasta `Kyara-bot-V2-main`: nesse caso mova o conteúdo dela para a pasta principal.
3. Reinicie o bot. O `connect.js` da raiz confere sozinho se falta algum pacote ou se a biblioteca do WhatsApp instalada é mais antiga que a pedida, e roda o `npm install` antes de ligar.
