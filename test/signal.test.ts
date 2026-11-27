import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { handleEnvelope, type SignalDeps, type SignalEnvelope } from '../src/server/ingest/signal.js';
import { getGuestByPhoneHash } from '../src/server/repo.js';
import { hashPhone } from '../src/server/db.js';
import { getLimitSettings, updateSettings } from '../src/server/settings.js';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const img = await readFile(`${FIXTURES}plain.png`);
const gif = await readFile(`${FIXTURES}still.gif`);

function mkDeps(): { deps: SignalDeps; replies: Array<{ recipient: string; message: string }> } {
  const replies: Array<{ recipient: string; message: string }> = [];
  return {
    replies,
    deps: {
      readAttachment: async (att) => (att.contentType === 'image/gif' ? gif : img),
      reply: (recipient, message) => replies.push({ recipient, message }),
    },
  };
}

const env = (over: Partial<SignalEnvelope>): SignalEnvelope => ({ ...over });

test('photo from a new Signal sender creates a guest and replies with the link', async () => {
  const phone = '+4915112340001';
  const { deps, replies } = mkDeps();
  await handleEnvelope(
    env({ sourceNumber: phone, sourceName: 'Bea', dataMessage: { attachments: [{ id: 'x', contentType: 'image/png', filename: 'p.png' }] } }),
    deps,
  );
  const g = getGuestByPhoneHash(hashPhone(phone));
  assert.ok(g, 'guest created');
  assert.equal(g!.source, 'signal');
  assert.equal(g!.display_name, 'Bea', 'sourceName saved as display_name');
  assert.equal(g!.phone_hash, hashPhone(phone), 'phone stored hashed');
  assert.equal(replies.length, 1, 'one reply sent');
  assert.match(replies[0]!.message, /\/g\//, 'reply contains gallery link');
  assert.equal(replies[0]!.recipient, phone);
});

test('number-privacy sender (sourceNumber=null) is identified by UUID', async () => {
  // Signal hides the phone number; only the ACI/UUID is present. Identity + reply
  // must fall back to it instead of dropping the message.
  const uuid = '57cbc47d-5283-43de-8556-251ad699bf41';
  const { deps, replies } = mkDeps();
  await handleEnvelope(
    env({ source: uuid, sourceNumber: null, sourceUuid: uuid, sourceName: 'Flo', dataMessage: { attachments: [{ id: 'u', contentType: 'image/png' }] } }),
    deps,
  );
  const g = getGuestByPhoneHash(hashPhone(uuid));
  assert.ok(g, 'guest created from UUID');
  assert.equal(g!.display_name, 'Flo');
  assert.equal(replies.length, 1, 'reply sent to the UUID');
  assert.equal(replies[0]!.recipient, uuid);
});

test('a second photo from the same sender does not resend the link', async () => {
  const phone = '+4915112340002';
  let r = mkDeps();
  await handleEnvelope(env({ sourceNumber: phone, dataMessage: { attachments: [{ id: 'a', contentType: 'image/png' }] } }), r.deps);
  assert.equal(r.replies.length, 1);
  r = mkDeps();
  await handleEnvelope(env({ sourceNumber: phone, dataMessage: { attachments: [{ id: 'b', contentType: 'image/png' }] } }), r.deps);
  assert.equal(r.replies.length, 0, 'link only sent once');
});

test('text-only message is ignored (no guest, no reply)', async () => {
  const phone = '+4915112340003';
  const { deps, replies } = mkDeps();
  await handleEnvelope(env({ sourceNumber: phone, dataMessage: { message: 'hallo' } }), deps);
  assert.equal(replies.length, 0);
  assert.equal(getGuestByPhoneHash(hashPhone(phone)), undefined);
});

test('gif attachment is rejected before ingest', async () => {
  const phone = '+4915112340004';
  const { deps, replies } = mkDeps();
  await handleEnvelope(env({ sourceNumber: phone, dataMessage: { attachments: [{ id: 'g', contentType: 'image/gif' }] } }), deps);
  assert.equal(replies.length, 0);
  assert.equal(getGuestByPhoneHash(hashPhone(phone)), undefined, 'no guest created for a gif-only message');
});

test('over the rate limit: guest gets a notice (once per cooldown) instead of silence', async () => {
  const phone = '+4915112340005';
  const before = getLimitSettings().rateLimitPerHour;
  updateSettings({ rateLimitPerHour: 2 });
  try {
    const three = { attachments: ['1', '2', '3'].map((id) => ({ id, contentType: 'image/png' })) };
    let r = mkDeps();
    await handleEnvelope(env({ sourceNumber: phone, dataMessage: three }), r.deps);
    assert.equal(r.replies.length, 2, 'link + limit notice');
    assert.match(r.replies[0]!.message, /\/g\//, 'first reply is the gallery link');
    assert.match(r.replies[1]!.message, /Limit von 2 Fotos/, 'notice names the limit');
    assert.match(r.replies[1]!.message, /1 Foto\(s\) wurden nicht/, 'notice counts the dropped photo');
    assert.match(r.replies[1]!.message, /ca\. \d+ Min/, 'notice says when to retry');
    assert.equal(r.replies[1]!.recipient, phone);

    r = mkDeps();
    await handleEnvelope(env({ sourceNumber: phone, dataMessage: { attachments: [{ id: '4', contentType: 'image/png' }] } }), r.deps);
    assert.equal(r.replies.length, 0, 'no second notice within the cooldown');
  } finally {
    updateSettings({ rateLimitPerHour: before });
  }
});
