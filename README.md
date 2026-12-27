# PLAYVOICE 2.0 Premium

Comunicador gamer: voz online em salas, chamadas individuais e em grupo,
amigos com mensagens privadas, servidores públicos/privados, chat com
emojis/figurinhas/imagens, música sincronizada, temas e papel de parede da
galeria — com selo de verificado controlado pelo criador.

Atualização do projeto original (antes chamado internamente de "Pulso"):
mesma arquitetura React/Vite + Node/Express + WebSocket, sem apagar
funcionalidades, contas ou dados existentes.

## Como o criador garante a conta de criador verificado

- No servidor novo, a **primeira conta criada** vira a conta do criador, já com o selo
  azul de verificado e o cargo 👑 CRIADOR.
- Para travar ainda mais, defina `OWNER_USERNAME` no servidor com o
  `@usuário` do criador antes de criar a conta: quem cadastrar/entrar com esse
  `@` vira criador.
- Só o criador coloca/tirar o verificado de qualquer pessoa, em
  **Configurações → Painel do criador** (imposto no servidor; admin de servidor
  não concede selo).
- Nome de exibição e `@usuário` são únicos (sem copiar nome dos outros,
  sem diferenciar maiúsculas/acentos/espaços) e imitar o criador/equipe é
  recusado no cadastro e na edição do perfil.

## Rodar local

Pré-requisito: Node.js 20+.

```bash
npm install --legacy-peer-deps
npm run dev        # desenvolvimento
npm run build      # build web (dist/)
npm start          # produção (serve o build + API + WebSocket)
```

Variáveis: veja `.env.example` (`PORT`, `APP_URL`, `OWNER_USERNAME`,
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
Apply**. Depois preencha `OWNER_USERNAME` (e, se quiser, as credenciais do
Spotify) nas variáveis do serviço.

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
