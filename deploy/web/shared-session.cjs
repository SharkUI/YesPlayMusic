const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

// Only playback and library reads may use the installation's account.
// Project only the arguments consumed by each endpoint into the SDK call.
const reads = new Map();
function allow(paths, fields) {
  for (const route of paths.split(' ')) reads.set(route, fields.split(' ').filter(Boolean));
}
allow('/song/url', 'id br');
allow('/song/detail /user/cloud/detail', 'ids id');
allow('/album /album/detail/dynamic /artists /lyric /simi/artist /simi/mv', 'id limit offset');
allow('/artist/album /artist/mv', 'id limit offset');
allow('/album/new', 'area limit offset');
allow('/user/account /personal_fm /recommend/resource /recommend/songs /playlist/catlist /toplist', '');
allow('/likelist /user/detail /user/playlist /user/record', 'uid limit offset type');
allow('/album/sublist /artist/sublist /mv/sublist /user/cloud', 'limit offset');
allow('/playlist/detail', 'id s');
allow('/playmode/intelligence/list', 'id pid sid count');
allow('/personalized', 'limit');
allow('/top/playlist /top/playlist/highquality', 'cat order limit offset before');
allow('/top/song /toplist/artist', 'type');
allow('/search', 'keywords type limit offset');
allow('/mv/detail /mv/url', 'mvid id r');

function readArgs(route, input, cookie) {
  if (!reads.has(route)) return null;
  const args = {cookie};
  for (const field of reads.get(route)) {
    if (typeof input[field] === 'string' || typeof input[field] === 'number') args[field] = input[field];
  }
  return args;
}

function sessionCookie(lines) {
  const pairs = (lines || []).map(line => line.split(';', 1)[0].trim())
    .filter(pair => /^(?:MUSIC_U|__csrf|NMTID|__remember_me)=[^;\s]+$/.test(pair));
  if (!pairs.some(pair => pair.startsWith('MUSIC_U='))) throw Error('Missing account session');
  return pairs.join('; ');
}

function createSharedSession(dir, music, clock = Date.now) {
  const filename = path.join(dir, 'session.json');
  let record, checkedAt = 0, pending, queue = Promise.resolve();
  // Serialize pairing, persistence and expiry checks across overlapping polls.
  function exclusive(fn) {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  }
  async function load() {
    if (record !== undefined) return;
    try {
      const data = JSON.parse(await fs.readFile(filename, 'utf8'));
      if (!data.cookie || !data.profile?.userId) throw Error('Invalid stored session');
      record = data;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      record = null;
    }
  }
  async function profile(cookie) {
    let result;
    try {
      result = await music.user_account({cookie});
    } catch (e) {
      if (e.body?.code === 301) return null;
      throw e;
    }
    const body = result.body;
    if (body?.code === 301 || (body?.code === 200 && body.profile === null)) return null;
    if (body?.code !== 200 || !Number.isSafeInteger(body.profile?.userId)) throw Error('Account unavailable');
    const {userId, nickname, avatarUrl, vipType} = body.profile;
    return {userId, nickname, avatarUrl, vipType};
  }
  async function save(data) {
    const tmp = path.join(dir, '.' + randomUUID());
    try {
      await fs.writeFile(tmp, JSON.stringify(data), {mode: 0o600, flag: 'wx', flush: true});
      await fs.rename(tmp, filename);
    } finally {
      await fs.rm(tmp, {force: true});
    }
    record = data;
    checkedAt = clock();
  }
  return {
    async cookie() {
      await exclusive(load);
      return record?.cookie;
    },
    recheck() {
      checkedAt = 0;
    },
    status() {
      return exclusive(async () => {
        await load();
        if (record && clock() - checkedAt >= 300000) {
          let current;
          try {
            current = await profile(record.cookie);
          } catch {
            // A temporary provider outage does not revoke a confirmed session.
            checkedAt = clock() - 240000;
            return {enabled: true, connected: true, profile: record.profile};
          }
          if (!current) {
            await fs.rm(filename, {force: true});
            record = null;
          } else {
            record.profile = current;
          }
          checkedAt = clock();
        }
        return {enabled: true, connected: !!record, profile: record?.profile || null};
      });
    },
    key() {
      return exclusive(async () => {
        await load();
        if (record) return {code: 200, shared: true, connected: true};
        if (!pending || clock() >= pending.until) {
          const reply = await music.login_qr_key({});
          const key = reply.body?.data?.unikey;
          if (typeof key !== 'string' || !key.length) throw Error('QR unavailable');
          pending = {key, until: clock() + 150000};
        }
        return {code: 200, shared: true, data: {unikey: pending.key}};
      });
    },
    check(key) {
      return exclusive(async () => {
        await load();
        if (record) return {code: 803, shared: true};
        if (!pending || pending.key !== key || clock() >= pending.until) return {code: 800, shared: true};
        if (pending.last && clock() - pending.last < 700) return {code: pending.code, shared: true};
        const reply = pending.cookie ? null : await music.login_qr_check({key});
        const code = pending.cookie ? 803 : reply.body?.code;
        if (code === 803) {
          const cookie = pending.cookie || sessionCookie(reply.cookie);
          pending.cookie = cookie;
          const account = await profile(cookie);
          if (!account) throw Error('QR login expired');
          await save({cookie, profile: account});
          pending = null;
        } else if (code === 800) {
          pending = null;
        } else if (code === 801 || code === 802) {
          pending.code = code;
          pending.last = clock();
        } else {
          throw Error('QR check unavailable');
        }
        return {code, shared: true};
      });
    },
  };
}

module.exports = {createSharedSession, readArgs};
