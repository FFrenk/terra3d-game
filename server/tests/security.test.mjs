import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createHandler } from '../node/server.mjs';
import { makeD1 } from '../node/d1.mjs';
import worker from '../worker.js';

test('security controls on the local game server', async t => {
  const db = new DatabaseSync(':memory:');
  const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
  db.exec(schema.replace(/^  provider .*\r?\n/m, '')); // существующая база до миграции
  db.exec('ALTER TABLE players DROP COLUMN sync_nonce');
  t.after(() => db.close());
  const now = Date.now(), player = 'test-player';
  db.prepare('INSERT INTO players (sub,nickname,nickname_lc,save,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(player, 'Тестовый игрок', 'тестовый игрок', JSON.stringify({ gems: 12 }), now, now);
  db.prepare('INSERT INTO player_meta (sub,code,alliance_id) VALUES (?,?,?)').run(player, 'ABCDEF', 1);
  db.prepare('INSERT INTO alliances (id,name,name_lc,emblem,code,leader,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(1, 'Тестовый альянс', 'тестовый альянс', '🛡️', 'TEST', player, now);

  const env = {
    DB: makeD1(db), SESSION_SECRET: randomBytes(32).toString('hex'),
    GOOGLE_CLIENT_ID: 'test-google-client', GOOGLE_CLIENT_SECRET: 'test-google-secret',
    YANDEX_CLIENT_ID: 'test-yandex-client', YANDEX_CLIENT_SECRET: 'test-yandex-secret',
    TWITCH_EXT_SECRET: randomBytes(32).toString('base64')
  };
  const publicDir = fileURLToPath(new URL('../../web', import.meta.url));
  const server = http.createServer(createHandler({ worker, env, publicDir, apkDir: publicDir, publicUrl: 'https://terra.test' }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const get = (path, init) => fetch(url + path, { redirect: 'manual', ...init });
  const send = (path, body, token) => get(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body)
  });

  await t.test('the game sends browser security headers', async () => {
    const r = await get('/');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    assert.match(await r.text(), /Content-Security-Policy.*script-src 'self'/);
  });

  await t.test('private API routes require a session', async () => {
    assert.equal((await get('/api/me')).status, 401);
    assert.deepEqual(await (await get('/api/twitch/status')).json(), { configured: true });
  });

  await t.test('VPS and worker enforce the request size limit', async () => {
    const size = 192 * 1024 + 1;
    assert.equal((await send('/api/auth/exchange', { details: 'x'.repeat(size) })).status, 413);
    const body = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(size)); c.close(); } });
    const r = await worker.fetch(new Request('https://terra.test/api/auth/exchange', { method: 'POST', body, duplex: 'half' }), env);
    assert.equal(r.status, 413);
  });

  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(32).toString('base64url');
  let token;
  await t.test('login uses the configured origin and a one-time code', async () => {
    const start = await get(`/auth/google/start?state=${state}&challenge=${challenge}`, { headers: { 'X-Forwarded-Host': 'alternate.test' } });
    assert.equal(start.status, 302);
    assert.equal(new URL(start.headers.get('location')).searchParams.get('redirect_uri'), 'https://terra.test/auth/google/callback');
    const wrongProvider = await get(`/auth/yandex/callback?state=${state}`);
    assert.equal(wrongProvider.status, 400);
    assert.match(wrongProvider.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(db.prepare('SELECT provider FROM logins WHERE state = ?').get(state).provider, 'google');

    // Результат входа от тестового провайдера, без внешнего аккаунта.
    const code = randomBytes(32).toString('base64url');
    db.prepare('UPDATE logins SET code = ?, sub = ? WHERE state = ?').run(code, player, state);
    const replies = await Promise.all([send('/api/auth/exchange', { code, state, verifier }), send('/api/auth/exchange', { code, state, verifier })]);
    assert.deepEqual(replies.map(r => r.status).sort(), [200, 401]);
    ({ token } = await replies.find(r => r.ok).json());
    assert.equal((await send('/api/auth/exchange', { code, state, verifier })).status, 401);
    assert.equal((await get('/api/me', { headers: { Authorization: 'Bearer ' + token } })).status, 200);
  });

  await t.test('alliance credit follows a confirmed debit', async () => {
    const receipts = await Promise.all([send('/api/alliance/donate', { amount: 10 }, token), send('/api/alliance/donate', { amount: 10 }, token)]);
    assert.deepEqual(receipts.map(r => r.status).sort(), [200, 409]);
    assert.equal(JSON.parse(db.prepare('SELECT save FROM players WHERE sub = ?').get(player).save).gems, 2);
    assert.equal(db.prepare('SELECT gems FROM alliances WHERE id = 1').get().gems, 10);
    assert.equal(db.prepare('SELECT gems FROM alliance_weekly WHERE alliance_id = 1').get().gems, 10);
    assert.equal(db.prepare('SELECT ally_gems FROM player_meta WHERE sub = ?').get(player).ally_gems, 10);
  });

  await t.test('Twitch links the right account with a single-use code', async () => {
    const invite = await send('/api/twitch/code', {}, token);
    assert.equal(invite.status, 200);
    const { code } = await invite.json();
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const header = encode({ alg: 'HS256' });
    const claims = encode({ opaque_user_id: 'UTestViewer', exp: Math.floor(Date.now() / 1000) + 60 });
    const signature = createHmac('sha256', Buffer.from(env.TWITCH_EXT_SECRET, 'base64')).update(`${header}.${claims}`).digest('base64url');
    const viewerToken = `${header}.${claims}.${signature}`;
    const result = await send('/api/twitch/link', { code, token: viewerToken });
    assert.equal(result.status, 200);
    assert.equal((await result.json()).uid, player);
    assert.equal(db.prepare('SELECT sub FROM twitch_links WHERE twitch_id = ?').get('UTestViewer').sub, player);
    assert.equal((await send('/api/twitch/link', { code, token: viewerToken })).status, 404);
  });

  await t.test('two saves based on the same cloud snapshot update the rankings once', async () => {
    const batch = env.DB.batch;
    const waiting = Promise.withResolvers();
    const timeout = setTimeout(waiting.resolve, 2000);
    let arrivals = 0;
    env.DB.batch = async statements => {
      // Оба клиента дочитывают один снимок до первой записи в базу.
      if (statements[0].sql.includes('sync_nonce = ?8')) {
        if (++arrivals === 2) waiting.resolve();
        await waiting.promise;
      }
      return batch(statements);
    };
    const submit = era => send('/api/sync', { save: {
      v: 7, unlocked: ['earth'], unis: ['sol'], ppr: { earth: 1 }, planets: { earth: { era, counts: { solar_collector: 1 } } },
      gems: 2, stats: { taps: 3 }
    } }, token);
    try {
      const replies = await Promise.all([submit(1), submit(2)]);
      assert.equal(arrivals, 2);
      assert.deepEqual(replies.map(r => r.status).sort(), [200, 409]);
      const winningEra = replies[0].ok ? 1 : 2;
      const conflict = await replies.find(r => r.status === 409).json();
      assert.equal(conflict.error, 'stale_save');
      assert.equal(conflict.save.planets.earth.era, winningEra);
      assert.equal(db.prepare("SELECT best FROM planet_scores WHERE planet = 'earth'").get().best, 10000000 + winningEra * 100000 + 1);
      assert.equal(db.prepare("SELECT best FROM planet_scores WHERE planet = 'u_sol'").get().best, 1);
      assert.equal(db.prepare('SELECT taps FROM alliances WHERE id = 1').get().taps, 3);
      assert.equal(db.prepare('SELECT taps FROM alliance_weekly WHERE alliance_id = 1').get().taps, 3);
    } finally {
      clearTimeout(timeout);
      env.DB.batch = batch;
    }
  });
});
