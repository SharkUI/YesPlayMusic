const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const {createSharedSession, readArgs} = require('./shared-session.cjs');

test('pair once, persist privately, survive restart and distinguish expiry from outages', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shared-music-'));
  t.after(() => fs.rm(dir, {force: true, recursive: true}));
  let now = 1e9, issued = 0, polled = 0, available = true, expired = false;
  const profile = {userId: 123, nickname: 'Test', avatarUrl: '', vipType: 0};
  const music = {
    login_qr_key: async () => ({body: {data: {unikey: 'fixture-' + ++issued}}}),
    login_qr_check: async () => {
      polled++;
      return {body: {code: 803, cookie: 'private'}, cookie: ['MUSIC_U=fixture; HttpOnly', 'unrelated=skip']};
    },
    user_account: async ({cookie}) => {
      assert.equal(cookie, 'MUSIC_U=fixture');
      if (!available) throw Error('offline');
      return {body: {code: 200, profile: expired ? null : {...profile, privateField: 'hidden'}}};
    },
  };
  let shared = createSharedSession(dir, music, () => now);
  assert.equal((await shared.status()).connected, false);
  const [a,b] = await Promise.all([shared.key(),shared.key()]);
  assert.deepEqual(a,b);
  assert.equal((await shared.check('unknown')).code,800);
  available = false;
  await assert.rejects(shared.check(a.data.unikey));
  available = true;
  const checks = await Promise.all([shared.check(a.data.unikey),shared.check(a.data.unikey)]);
  for (const result of checks) assert.deepEqual(result, {code: 803, shared: true});
  assert.equal(polled,1);
  assert.equal((await fs.stat(path.join(dir,'session.json'))).mode & 0o777, 0o600);
  shared = createSharedSession(dir,music,() => now);
  assert.deepEqual(await shared.status(), {enabled: true, connected: true, profile});
  assert.equal((await shared.key()).connected,true);
  available = false;
  now += 310000;
  assert.equal((await shared.status()).connected,true);
  available = true;
  expired = true;
  now += 310000;
  assert.equal((await shared.status()).connected,false);
  assert.equal(await shared.cookie(),undefined);
  assert.notEqual((await shared.key()).data.unikey,a.data.unikey);
});

test('shared callers can read playback data but neither change the account nor select SDK options', () => {
  assert.deepEqual(readArgs('/song/url',{id:'10',br:320000,domain:'unused',cookie:'unused'},'fixture'),
    {cookie:'fixture',id:'10',br:320000});
  for (const route of ['/like','/login','/logout','/playlist/delete','/cloud','/unknown']) {
    assert.equal(readArgs(route,{},'fixture'),null);
  }
});
