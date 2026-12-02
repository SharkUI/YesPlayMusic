const express = require('express');
const path = require('node:path');
const music = require('@neteaseapireborn/api');
const routes = require('./routes.json');
const {randomBytes} = require('node:crypto');
const {Readable} = require('node:stream');
const {pipeline} = require('node:stream/promises');
const app = express();
const {createSharedSession, readArgs} = require('./shared-session.cjs');
const shared = process.env.SHARED_MUSIC_DIR && createSharedSession(process.env.SHARED_MUSIC_DIR, music);
const streams = new Map();
const fs = require('node:fs/promises');
const inbox = process.env.PLAY_ARCHIVE_INBOX;

function relayUrl(track) {
  if (!track.url) return;
  const target = new URL(track.url);
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password ||
      target.port || !/^m[0-9]+\.music\.126\.net$/.test(target.hostname)) return;
  target.protocol = 'https:';
  const now = Date.now();
  for (const [key, value] of streams) {
    if (value.until <= now) streams.delete(key);
  }
  if (streams.size >= 512) streams.delete(streams.keys().next().value);
  const key = randomBytes(24).toString('hex');
  const until = now + 1000 * Math.min(Number(track.expi) || 900, 3600);
  const audio = {id: track.id, ext: String(track.type).toLowerCase(), md5: track.md5,
    size: track.size, preview: Boolean(track.freeTrialInfo), until};
  streams.set(key, {target, until, audio});
  track.url = '/media/' + key;
}
const host = '127.0.0.1:17981';
app.disable('x-powered-by');
app.use((req, res, next) => {
  if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host) || req.headers['sec-fetch-site'] === 'cross-site') {
    return res.sendStatus(403);
  }
  res.set('Referrer-Policy', 'no-referrer');
  next();
});
app.use('/artwork', require('./artwork.cjs'));
app.post('/archive/:key', express.json({limit: '4kb'}), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const key = req.params.key;
  const entry = streams.get(key);
  if (!inbox || !entry || entry.until <= Date.now()) return res.sendStatus(404);
  const {id, title, artist} = req.body || {};
  const {audio} = entry;
  if (!Number.isSafeInteger(id) || id !== audio.id || typeof title !== 'string' ||
      typeof artist !== 'string') return res.sendStatus(400);
  if (!/^(mp3|flac|aac|m4a|wav|ogg|opus|alac|aiff)$/.test(audio.ext) ||
      !/^[a-f0-9]{32}$/.test(audio.md5) || !Number.isSafeInteger(audio.size) ||
      audio.size <= 0 || audio.size > 1024 ** 3) return res.sendStatus(422);
  // Publish a complete job atomically. The host worker never gets account cookies.
  const tmp = path.join(inbox, '.' + randomBytes(16).toString('hex'));
  try {
    await fs.writeFile(tmp, JSON.stringify({...audio, key, title, artist}), {mode: 0o600, flag: 'wx'});
    await fs.rename(tmp, path.join(inbox, key + '.json'));
    res.sendStatus(202);
  } catch {
    await fs.unlink(tmp).catch(() => {});
    res.sendStatus(503);
  }
});
app.get('/media/:key', async (req, res) => {
  const entry = streams.get(req.params.key);
  if (!entry || entry.until <= Date.now()) return res.sendStatus(404);
  const range = req.headers.range;
  if (range && !/^bytes=(?:[0-9]+-[0-9]*|-[0-9]+)$/.test(range)) return res.sendStatus(416);
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  try {
    const response = await fetch(entry.target, {
      redirect: 'error',
      headers: range ? { Range: range } : {},
      method: req.method,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120000)])
    });
    if (![200,206,416].includes(response.status)) {
      await response.body?.cancel();
      return res.sendStatus(502);
    }
    for (const name of ['content-type','content-length','content-range','accept-ranges']) {
      if (response.headers.has(name)) res.set(name, response.headers.get(name));
    }
    res.status(response.status).set('Cache-Control','private, no-store');
    if (!response.body) return res.end();
    await pipeline(Readable.fromWeb(response.body), res);
  } catch {
    if (!res.headersSent && !res.destroyed) res.sendStatus(502);
    else res.destroy();
  }
});
app.use('/api', express.json({limit:'100kb'}), express.urlencoded({extended:false}), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.method === 'GET' && req.path === '/shared/status') {
    try { return res.json(shared ? await shared.status() : {enabled: false, connected: false}); }
    catch { return res.status(503).json({code: 503}); }
  }
  if (shared && ['/login/qr/key', '/login/qr/check'].includes(req.path)) {
    if (req.method !== 'GET') return res.sendStatus(405);
    try {
      if (req.path.endsWith('/key')) await shared.status();
      return res.json(req.path.endsWith('/key') ? await shared.key() : await shared.check(req.query.key));
    } catch { return res.status(503).json({code: 503}); }
  }
  const handler = Object.hasOwn(routes, req.path) && music[routes[req.path]];
  if (!['GET','POST'].includes(req.method) || typeof handler !== 'function') return res.sendStatus(404);
  let args = {...req.query, ...req.body};
  const useShared = req.query._shared === '1';
  delete args._shared;
  for (const name of ['proxy','realIP','ip','e_r','baseUrl','domain','crypto','cookie']) delete args[name];
  args.cookie = (req.headers.cookie || '').split(';').map(pair => pair.trim())
    .filter(pair => /^(MUSIC_U|MUSIC_A|__csrf|NMTID|__remember_me)=/.test(pair)).join('; ');
  try {
    if (useShared) {
      const cookie = shared && await shared.cookie();
      if (!cookie) return res.status(401).json({code: 301, msg: '共享账号需要扫码登录'});
      args = readArgs(req.path, args, cookie);
      if (!args) return res.status(403).json({code: 403, msg: '共享账号仅供播放和浏览'});
    }
    const result = await handler(args);
    if (req.path === '/song/url' && Array.isArray(result.body?.data)) {
      for (const track of result.body.data) relayUrl(track);
    }
    if (!useShared && result.cookie?.length) res.setHeader('Set-Cookie', result.cookie);
    if (useShared && result.body) {
      delete result.body.cookie;
      if (result.body.code === 301) {
        shared.recheck();
        return res.status(401).json({code: 301, msg: '共享账号需要扫码登录'});
      }
      if (req.path === '/user/account') {
        const state = await shared.status();
        return res.json({code: state.connected ? 200 : 301, profile: state.profile});
      }
    }
    res.status(result.status || 200).json(result.body);
  } catch (error) {
    if (useShared && error.body?.code === 301) shared.recheck();
    res.status(Number(error.status) || 502).json({code: error.body?.code || 502, msg: (!useShared && error.body?.msg) || 'Music API request failed'});
  }
});
app.use(express.static(path.join(__dirname,'web')));
app.get('*', (req,res) => res.sendFile(path.join(__dirname, 'web/index.html')));
app.listen(8080, '0.0.0.0');
