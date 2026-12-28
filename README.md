# PLAYVOICE 2.0 Premium

Comunicador gamer: voz online em salas, chamadas individuais e em grupo,
amigos com mensagens privadas, servidores públicos/privados, chat com
emojis/figurinhas/imagens, música sincronizada, temas e papel de parede da
galeria — com selo de verificado controlado pelo criador.

Atualização do projeto original (antes chamado internamente de "Pulso"):
mesma arquitetura React/Vite + Node/Express + WebSocket, sem apagar
funcionalidades, contas ou dados existentes.

## Como o criador reivindica CRIADOR e verificado (app Admin)

- Nada é automático: conta nova no PlayVoice nasce comum, sem cargo e sem
  selo — nem a do criador.
- Ele entra no app separado **PLAYVOICE ADMIN** com a conta dele e, se ainda
  não houver criador, coloca/confirma o nome e o `@usuário` dele de criador.
  Ao confirmar, o servidor vincula o 👑 CRIADOR só àquela conta e **bloqueia
  a função para sempre** (ninguém mais reivindica, nem instalando o Admin).
- O selo azul também não vem junto: depois de reivindicar, ele se dá o
  verificado pelo Admin (e pode tirar/adicionar o próprio selo quando
  quiser; o cargo CRIADOR não se perde e ele não pode se banir).
- Só o criador, pelo Admin, dá/tira verificado e bane/desbane contas. O APK
  do PlayVoice não tem painel de administração.
- Nome de exibição e `@usuário` são únicos (sem copiar nome dos outros,
  sem diferenciar maiúsculas/acentos/espaços) e imitar o criador/equipe é
  recusado no cadastro e na edição do perfil.

## Bots só se a pessoa quiser

- Nenhum bot entra sozinho: servidor novo nasce sem bots e sem canal
  `comandos-bot`.
- Quem quiser adiciona em Configurações do servidor → **Bots e comandos**:
  bot pronto (DJ PlayVoice, Juiz ou Guardião) ou bot personalizado.
  Dá pra pausar e remover qualquer bot quando não quiser mais.
- Na migração, os bots automáticos antigos (DJ/Juiz/Guardião que vieram
  forçados) saem dos servidores existentes; bot adicionado de propósito
  fica. Servidores, canais e contas das pessoas não são apagados.

## Rodar local

Pré-requisito: Node.js 20+.

```bash
npm install --legacy-peer-deps
npm run dev        # desenvolvimento
npm run build      # build web (dist/)
npm start          # produção (serve o build + API + WebSocket)
```

Variáveis: veja `.env.example` (`PORT`, `APP_URL`,
`SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `DATA_DIR`).

## Testes

```bash
npm run test:server   # servidor em produção local, 2 clientes
node tests/test-browser.mjs   # interface em Chromium (viewport de celular)
```

## APK Android

```bash
./build-apk.sh
```

Gera `out/PLAYVOICE-2.0.apk` (pacote `com.thscity.playvoice`, Android 8+,
retrato), com serviço de primeiro plano de microfone para a voz continuar
em segundo plano e notificação com voltar/mutar. O endereço do servidor vai
embutido e invisível no APK; o app conecta sozinho, com retentativas.

## Deploy (Render)

O `render.yaml` na raiz define o serviço `playvoice-ths` (Node, plano
free). No Render: **New → Blueprint → repositório `playvoice-servidor` →
Apply**. Se quiser, preencha as credenciais do Spotify nas variáveis do
serviço.

Limites honestos:

- **Render Free dorme** após ~15 min sem uso; a primeira conexão pode
  demorar enquanto o servidor acorda (o app tenta de novo sozinho).
- **Disco temporário no plano free**: contas, servidores e mensagens ficam
  em JSON local e podem resetar em reinício/redeploy. Para persistência
  real, use disco persistente ou banco externo.
- **Voz WebRTC com STUN público, sem TURN**: em rede muito restrita
  (CGNAT/firewall), o áudio entre aparelhos pode não conectar.
- **Spotify completo** (busca oficial e controle) depende de
  `SPOTIFY_CLIENT_ID`/`SPOTIFY_CLIENT_SECRET` no servidor e, para
  controlar a reprodução, conta Premium com dispositivo ativo. Sem isso,
  link/embed/fila sincronizada e músicas do aparelho funcionam.
- O código de acesso da conta é mostrado na cartinha dentro do app;
  não há envio real de e-mail configurado.
- **Recuperação de senha (2.0.8)**: toda conta recebe um código de
  recuperação ao ser criada (mostrado uma vez, só o hash fica no servidor).
  "Esqueci minha senha" usa e-mail + código guardado + nova senha; o código
  é de uso único e um novo é gerado. Logado, dá pra gerar outro em
  Configurações → Conta e segurança.
