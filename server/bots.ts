import crypto from 'node:crypto';
import type { ChatMessage, ServerBot, ServerData, SpotifyTrack, UserProfile } from '../shared/types.ts';
import { extractSpotifyTrackId } from './oauthHelpers.ts';

export interface BotExecutionContext {
  server: ServerData;
  channelId: string;
  author: UserProfile;
  rawContent: string;
  users: UserProfile[];
  onAddTrack: (track: SpotifyTrack, playNow?: boolean) => void;
  onSkipTrack: () => SpotifyTrack | null;
  onTogglePause: () => boolean;
  onClearChannel?: (count: number) => void;
}

export interface BotExecutionResult {
  botMessage?: ChatMessage;
  notification?: { title: string; body: string; kind: 'bot' | 'spotify' };
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function createBotMessage(
  bot: ServerBot,
  serverId: string,
  channelId: string,
  content: string,
  embed?: ChatMessage['embed'],
): ChatMessage {
  return {
    id: makeId('msg'),
    channelId,
    serverId,
    authorId: bot.id,
    authorName: bot.name,
    authorColor: bot.avatarColor,
    isBot: true,
    content,
    createdAt: Date.now(),
    reactions: [],
    embed,
  };
}

export function processBotCommand(ctx: BotExecutionContext): BotExecutionResult | null {
  const text = ctx.rawContent.trim();
  if (!text.startsWith('/') && !text.startsWith('!')) return null;

  const prefix = text[0];
  const parts = text.slice(1).split(/\s+/);
  const cmd = (parts[0] || '').toLowerCase();
  const arg = parts.slice(1).join(' ').trim();
  if (!cmd) return null;

  const enabledBots = ctx.server.bots.filter((b) => b.enabled);
  const findBot = (type: ServerBot['type']) => enabledBots.find((b) => b.type === type);

  // Check custom bots first
  for (const bot of enabledBots.filter((b) => b.type === 'custom')) {
    if (bot.prefix && prefix !== bot.prefix && prefix !== '/') continue;
    const spec = bot.commands.find((c) => c.name.toLowerCase() === cmd);
    if (spec) {
      const rendered = (spec.responseTemplate || `Comando /${cmd} executado por ${ctx.author.name}.`)
        .replace(/\{usuario\}/gi, ctx.author.name)
        .replace(/\{servidor\}/gi, ctx.server.name)
        .replace(/\{arg\}/gi, arg || '—');
      return {
        botMessage: createBotMessage(bot, ctx.server.id, ctx.channelId, '', {
          kind: 'info',
          title: `${bot.name} · /${spec.name}`,
          description: rendered,
          color: bot.avatarColor,
        }),
        notification: {
          title: `${bot.name} respondeu em ${ctx.server.name}`,
          body: rendered.slice(0, 120),
          kind: 'bot',
        },
      };
    }
  }

  // DJ Pulso (music commands)
  const musicBot = findBot('music');
  if (musicBot && ['play', 'tocar', 'skip', 'pular', 'pause', 'pausar', 'fila'].includes(cmd)) {
    if (cmd === 'play' || cmd === 'tocar') {
      if (!arg) {
        return {
          botMessage: createBotMessage(
            musicBot,
            ctx.server.id,
            ctx.channelId,
            'Informe o nome da música ou cole um link do Spotify. Exemplo: `/play https://open.spotify.com/track/...`',
          ),
        };
      }
      const spotifyTrackId = extractSpotifyTrackId(arg);
      const track: SpotifyTrack = {
        id: spotifyTrackId || makeId('trk'),
        title: spotifyTrackId ? `Faixa Spotify (${spotifyTrackId.slice(0, 6)}…)` : arg.slice(0, 80),
        artist: spotifyTrackId ? 'Adicionada via link do Spotify' : `Pedido de ${ctx.author.name}`,
        durationMs: 210000,
        spotifyUrl: spotifyTrackId ? `https://open.spotify.com/track/${spotifyTrackId}` : undefined,
        spotifyUri: spotifyTrackId ? `spotify:track:${spotifyTrackId}` : undefined,
        addedBy: ctx.author.name,
      };
      ctx.onAddTrack(track, true);
      return {
        botMessage: createBotMessage(musicBot, ctx.server.id, ctx.channelId, '', {
          kind: 'music',
          title: 'Adicionada à sessão de escuta',
          description: `${track.title} — ${track.artist}`,
          color: '#1DB954',
          track,
          fields: [{ label: 'Pedido por', value: ctx.author.name }],
        }),
        notification: {
          title: `Ouvir Juntos · ${ctx.server.name}`,
          body: `${ctx.author.name} colocou "${track.title}" para tocar.`,
          kind: 'spotify',
        },
      };
    }

    if (cmd === 'skip' || cmd === 'pular') {
      const next = ctx.onSkipTrack();
      return {
        botMessage: createBotMessage(
          musicBot,
          ctx.server.id,
          ctx.channelId,
          next
            ? `Faixa pulada por ${ctx.author.name}. Tocando agora: ${next.title} — ${next.artist}.`
            : 'Não há mais faixas na fila da sessão de escuta.',
        ),
      };
    }

    if (cmd === 'pause' || cmd === 'pausar') {
      const isPlaying = ctx.onTogglePause();
      return {
        botMessage: createBotMessage(
          musicBot,
          ctx.server.id,
          ctx.channelId,
          isPlaying
            ? `Reprodução retomada por ${ctx.author.name}.`
            : `Reprodução pausada por ${ctx.author.name}.`,
        ),
      };
    }

    if (cmd === 'fila') {
      return {
        botMessage: createBotMessage(
          musicBot,
          ctx.server.id,
          ctx.channelId,
          'Abra o painel **Ouvir Juntos** no canto superior direito para ver a fila completa, buscar no Spotify e sincronizar com o squad.',
        ),
      };
    }
  }

  // Juiz Bot (gaming tools)
  const gameBot = findBot('games');
  if (gameBot && ['dado', 'roll', 'sortear', 'time', 'times', 'enquete', 'partida'].includes(cmd)) {
    if (cmd === 'dado' || cmd === 'roll') {
      const maxMatch = arg.match(/^d?(\d+)$/i);
      const sides = maxMatch ? Math.min(1000, Math.max(2, Number(maxMatch[1]))) : 20;
      const result = Math.floor(Math.random() * sides) + 1;
      return {
        botMessage: createBotMessage(gameBot, ctx.server.id, ctx.channelId, '', {
          kind: 'dice',
          title: `Rolagem de d${sides}`,
          description: `${ctx.author.name} tirou ${result}.`,
          color: gameBot.avatarColor,
          fields: [
            { label: 'Dado', value: `d${sides}` },
            { label: 'Resultado', value: String(result) },
          ],
        }),
      };
    }

    if (cmd === 'sortear') {
      const options = arg
        .split(/[,;|]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (options.length < 2) {
        return {
          botMessage: createBotMessage(
            gameBot,
            ctx.server.id,
            ctx.channelId,
            'Separe pelo menos duas opções por vírgula. Exemplo: `/sortear Valorant, CS2, Rocket League`',
          ),
        };
      }
      const winner = options[Math.floor(Math.random() * options.length)];
      return {
        botMessage: createBotMessage(gameBot, ctx.server.id, ctx.channelId, '', {
          kind: 'match',
          title: 'Sorteio concluído',
          description: `Opção escolhida: ${winner}`,
          color: gameBot.avatarColor,
          fields: [{ label: 'Opções', value: options.join(', ') }],
        }),
      };
    }

    if (cmd === 'time' || cmd === 'times') {
      const players = arg
        .split(/[,;|]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (players.length < 2) {
        return {
          botMessage: createBotMessage(
            gameBot,
            ctx.server.id,
            ctx.channelId,
            'Informe os nomes separados por vírgula. Exemplo: `/times Lucas, Bia, Rafa, Pedro`',
          ),
        };
      }
      const shuffled = [...players];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      const mid = Math.ceil(shuffled.length / 2);
      return {
        botMessage: createBotMessage(gameBot, ctx.server.id, ctx.channelId, '', {
          kind: 'match',
          title: 'Times equilibrados',
          color: gameBot.avatarColor,
          fields: [
            { label: 'Time A', value: shuffled.slice(0, mid).join(', ') },
            { label: 'Time B', value: shuffled.slice(mid).join(', ') || '—' },
          ],
        }),
      };
    }

    if (cmd === 'enquete') {
      const partsPoll = arg
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      if (partsPoll.length < 3) {
        return {
          botMessage: createBotMessage(
            gameBot,
            ctx.server.id,
            ctx.channelId,
            'Use `|` para separar pergunta e opções. Exemplo: `/enquete Qual jogo hoje? | Valorant | CS2 | Minecraft`',
          ),
        };
      }
      const [question, ...labels] = partsPoll;
      return {
        botMessage: createBotMessage(gameBot, ctx.server.id, ctx.channelId, '', {
          kind: 'poll',
          title: 'Enquete ao vivo',
          color: gameBot.avatarColor,
          poll: {
            question: question.slice(0, 140),
            options: labels.slice(0, 6).map((label) => ({
              id: makeId('opt'),
              label: label.slice(0, 60),
              votes: [],
            })),
          },
        }),
        notification: {
          title: `Nova enquete em ${ctx.server.name}`,
          body: `${ctx.author.name}: ${question}`,
          kind: 'bot',
        },
      };
    }

    if (cmd === 'partida') {
      const gameName = arg || 'Partida rápida';
      return {
        botMessage: createBotMessage(gameBot, ctx.server.id, ctx.channelId, '', {
          kind: 'match',
          title: `Convocação: ${gameName.slice(0, 60)}`,
          description: `${ctx.author.name} chamou o squad para jogar! Entre em um canal de voz para começar.`,
          color: '#F59E0B',
          fields: [
            { label: 'Host', value: ctx.author.name },
            { label: 'Status', value: 'Aberto para o squad' },
          ],
        }),
        notification: {
          title: `Chamada para jogar · ${ctx.server.name}`,
          body: `${ctx.author.name} chamou o squad para ${gameName}!`,
          kind: 'bot',
        },
      };
    }
  }

  // Guardião (moderation & help)
  const modBot = findBot('moderation');
  if (modBot && ['ajuda', 'help', 'aviso', 'limpar'].includes(cmd)) {
    if (cmd === 'ajuda' || cmd === 'help') {
      const lines: { label: string; value: string }[] = [];
      for (const b of enabledBots) {
        lines.push({
          label: `${b.name} (${b.commands.length} comandos)`,
          value: b.commands.map((c) => `/${c.name}`).join(', '),
        });
      }
      return {
        botMessage: createBotMessage(modBot, ctx.server.id, ctx.channelId, '', {
          kind: 'info',
          title: 'Comandos disponíveis neste servidor',
          description: 'Use qualquer comando abaixo diretamente no chat de texto.',
          color: modBot.avatarColor,
          fields: lines,
        }),
      };
    }

    if (cmd === 'aviso') {
      if (!arg) {
        return {
          botMessage: createBotMessage(modBot, ctx.server.id, ctx.channelId, 'Use `/aviso mensagem` para enviar um comunicado ao servidor.'),
        };
      }
      return {
        botMessage: createBotMessage(modBot, ctx.server.id, ctx.channelId, '', {
          kind: 'alert',
          title: `Aviso de ${ctx.author.name}`,
          description: arg.slice(0, 300),
          color: '#F59E0B',
        }),
        notification: {
          title: `Aviso · ${ctx.server.name}`,
          body: arg.slice(0, 120),
          kind: 'bot',
        },
      };
    }

    if (cmd === 'limpar') {
      const count = Math.min(50, Math.max(1, Number(arg) || 5));
      ctx.onClearChannel?.(count);
      return {
        botMessage: createBotMessage(
          modBot,
          ctx.server.id,
          ctx.channelId,
          `${ctx.author.name} solicitou a limpeza das últimas ${count} mensagens.`,
        ),
      };
    }
  }

  return null;
}
