import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { generateLocalDemo } from '../scripts/generate-local-demo.mjs';
import { reserveAiUsage } from '../server/ai-quota.mjs';
import { isSupportedPushEndpoint } from '../server/webpush.mjs';

async function start(t, config = {}) {
  const socket = createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const child = spawn(process.execPath, ['server/server.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { PATH: process.env.PATH, PORT: String(port), ...config },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    let errors = '';
    child.stderr.on('data', data => { errors += data; });
    child.stdout.once('data', resolve);
    child.once('exit', code => reject(new Error(`Server exited with ${code}: ${errors}`)));
    child.once('error', reject);
  });
  return (path, options) => fetch(`http://127.0.0.1:${port}${path}`, options);
}

const post = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('the default web app needs no bundled data or credentials', async t => {
  const request = await start(t);
  assert.equal((await request('/')).status, 200);
  assert.equal((await request('/icons/mochi.svg')).status, 200);
  const config = await (await request('/config.js')).text();
  assert.match(config, /"apiBase":"api\/v1"/);
  assert.match(config, /"museumAvailable":false/);
  assert.match(config, /"authAvailable":false/);
  const health = await (await request('/api/v1/health')).json();
  assert.equal(health.sessions, 0);
  assert.equal(health.people, 0);
  assert.equal((await request('/vendor/museum/museum_data.js')).status, 404);
  assert.equal((await request('/data/sandbox/program.json')).status, 404);
  assert.equal((await request('/.env')).status, 404);
});

test('an operator can load fictional programme, abstracts and Museum inputs from outside the web root', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mochi-release-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await generateLocalDemo(directory);
  const request = await start(t, {
    MOCHI_BASE_PATH: '/mochi',
    MOCHI_PROGRAM_FILE: join(directory, 'program.json'),
    MOCHI_MUSEUM_FILE: join(directory, 'museum.json'),
    MOCHI_CORPUS_FILE: join(directory, 'corpus.json'),
    // A configured provider can never be used by this guest.
    OPENAI_API_KEY: 'fake-test-placeholder',
    OPENAI_MODEL: 'fake-test-placeholder',
  });
  const call = (path, options) => request('/mochi' + path, options);
  assert.equal((await call('/')).status, 200);
  const health = await (await call('/api/v1/health')).json();
  assert.deepEqual([health.sessions, health.items, health.people], [3, 3, 4]);
  const results = await (await call('/api/v1/sessions?q=Readable')).json();
  assert.equal(results.sessions[0].title, 'Readable navigation');
  const item = await (await call('/api/v1/items/demo-work-1')).json();
  assert.match(item.item.abstract, /fictional example/);
  const answer = await (await call('/api/v1/ask', post({ question: 'Where is Readable navigation?' }))).json();
  assert.match(answer.text, /Room 1/);
  assert.notEqual(answer.engine, 'gpt');
  assert.equal((await call('/api/v1/ask/vision', post({}))).status, 401);
  for (const route of ['session', 'sdp', 'lookup']) {
    const response = await call('/api/v1/ask/realtime/' + route, post({}));
    assert.ok([401, 403].includes(response.status));
  }
  const corpus = await (await call('/vendor/museum/data.js')).text();
  assert.match(corpus, /^window\.CHI26_STUDIO_DATA = /);
  assert.match(corpus, /Demo Researcher 1/);
  assert.match(await (await call('/vendor/museum/museum_data.js')).text(), /Fictional exhibition/);
});

test('daily model usage applies both the account and app cap', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mochi-release-quota-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const env = { MOCHI_DATA_DIR: directory, MOCHI_AI_DAILY_PER_ACCOUNT: '1', MOCHI_AI_DAILY_APP: '2' };
  const now = Date.now();
  await reserveAiUsage('demo-account-a', env, now);
  await assert.rejects(reserveAiUsage('demo-account-a', env, now), error => error.status === 429 && error.details?.scope === 'account');
  await reserveAiUsage('demo-account-b', env, now);
  await assert.rejects(reserveAiUsage('demo-account-c', env, now), error => error.status === 429 && error.details?.scope === 'app');
});

test('push sends only to supported browser services', () => {
  assert.equal(isSupportedPushEndpoint('https://fcm.googleapis.com/fixture'), true);
  assert.equal(isSupportedPushEndpoint('https://example.invalid/fixture'), false);
  assert.equal(isSupportedPushEndpoint('http://fcm.googleapis.com/fixture'), false);
});
