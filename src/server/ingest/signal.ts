import { spawn, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { getOrCreateSignalGuest, markLinkSent, minutesUntilSlotFree } from '../repo.js';
import { getLimitSettings } from '../settings.js';
import { buildLink, ingestPhoto, type PhotoIngest } from './types.js';

const signalDataDir =
  process.env.SIGNAL_DATA_DIR || join(homedir(), '.local', 'share', 'signal-cli');

export interface SignalAttachment {
  id: string;
  contentType?: string;
  filename?: string;
}

export interface SignalEnvelope {
  source?: string;
  sourceNumber?: string | null;
  sourceUuid?: string;
  sourceName?: string;
  dataMessage?: { message?: string | null; attachments?: SignalAttachment[] };
}

/** Side-effecting hooks, injected so envelope handling is testable without a daemon. */
export interface SignalDeps {
  readAttachment: (att: SignalAttachment) => Promise<Buffer>;
  reply: (recipient: string, message: string) => void;
}

/** Don't flood a guest who keeps sending over the limit: one notice per window. */
const RATE_NOTICE_COOLDOWN_MS = 60_000;
const rateNoticeAt = new Map<string, number>();

/** Photos only — drop gifs and anything non-image (stickers/voice/video/docs). */
function isAcceptableImage(att: SignalAttachment): boolean {
  const ct = att.contentType ?? '';
  return ct.startsWith('image/') && ct !== 'image/gif';
}

/**
 * Process one inbound Signal envelope: ingest its image attachments and, for a
 * first-time sender, reply with their gallery link.
 */
export async function handleEnvelope(env: SignalEnvelope, deps: SignalDeps): Promise<void> {
  // Signal's phone-number privacy usually hides the number (sourceNumber=null),
  // leaving only the sender's ACI/UUID. That UUID is a stable per-account id, so
  // use it as the identity when the number isn't shared. Reply goes to the same id.
  const sender = env.sourceNumber || env.sourceUuid || env.source;
  if (!sender) return;

  const attachments = (env.dataMessage?.attachments ?? []).filter(isAcceptableImage);
  if (attachments.length === 0) return; // text/sticker/voice/gif/video → ignore

  const { guest, isNew } = getOrCreateSignalGuest(sender, env.sourceName);

  let anyAccepted = false;
  let rateLimited = 0;
  for (const att of attachments) {
    let buffer: Buffer;
    try {
      buffer = await deps.readAttachment(att);
    } catch {
      continue;
    }
    const outcome = await ingestPhoto(guest, buffer, att.filename ?? 'signal.jpg');
    if (outcome.accepted) anyAccepted = true;
    else if (outcome.reason === 'rate_limit') rateLimited++;
  }

  if (anyAccepted && (isNew || !guest.link_sent_at)) {
    deps.reply(sender, config.botReplyTemplate.replace('{link}', buildLink(guest.token)));
    markLinkSent(guest.token);
  }

  // Over the limit: tell the guest instead of dropping silently (web shows a toast).
  if (rateLimited > 0) {
    const now = Date.now();
    if (now - (rateNoticeAt.get(guest.token) ?? 0) >= RATE_NOTICE_COOLDOWN_MS) {
      rateNoticeAt.set(guest.token, now);
      const message = config.botRateLimitTemplate
        .replaceAll('{limit}', String(getLimitSettings().rateLimitPerHour))
        .replaceAll('{count}', String(rateLimited))
        .replaceAll('{minutes}', String(minutesUntilSlotFree(guest.token)))
        .replaceAll('{link}', buildLink(guest.token));
      deps.reply(sender, message);
    }
  }
}

/**
 * Spawns `signal-cli -a <number> jsonRpc` and bridges its newline-delimited
 * JSON-RPC `receive` notifications into the shared ingest path.
 */
export function createSignalIngest(): PhotoIngest {
  let child: ChildProcess | null = null;
  let stdoutBuf = '';

  function sendRpc(method: string, params: unknown): void {
    child?.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method, params, id: randomUUID() })}\n`);
  }

  const deps: SignalDeps = {
    readAttachment: (att) => readFile(join(signalDataDir, 'attachments', att.id)),
    reply: (recipient, message) => sendRpc('send', { recipient: [recipient], message }),
  };

  function handleLine(line: string): void {
    let msg: { method?: string; params?: { envelope?: SignalEnvelope } };
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.method === 'receive' && msg.params?.envelope) {
      handleEnvelope(msg.params.envelope, deps).catch((err) =>
        console.error('[signal] ingest error', err),
      );
    }
  }

  function onData(chunk: Buffer): void {
    stdoutBuf += chunk.toString('utf8');
    let nl: number;
    while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (line) handleLine(line);
    }
  }

  return {
    async start() {
      if (!config.signalEnabled) {
        console.log('[signal] disabled (SIGNAL_ENABLED=false) — web upload only');
        return;
      }
      console.log(`[signal] starting signal-cli for ${config.signalNumber}`);
      child = spawn(config.signalCliPath, ['-a', config.signalNumber, 'jsonRpc'], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      child.stdout?.on('data', onData);
      child.stderr?.on('data', (d: Buffer) => process.stderr.write(`[signal-cli] ${d}`));
      child.on('exit', (code) => console.error(`[signal] signal-cli exited with code ${code}`));
    },
    async stop() {
      child?.kill();
      child = null;
    },
  };
}
