const { Router } = require('express');

const artwork = Router();
// Only the image CDN's object keys are routable. No user-supplied URL or redirect.
const imagePath = /^\/(p[0-9]{1,2})\/([\w=-]{1,128})\/(\d{1,24}\.(?:jpe?g|png|gif|webp))$/i;
const maxBytes = 8 * 1024 * 1024;
const imageTypes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp']);

artwork.get(imagePath, async (req, res) => {
  const size = /^(\d{1,4})y(\d{1,4})$/.exec(req.query.param);
  if (!size || size.slice(1).some(n => Number(n) < 1 || Number(n) > 2048)) {
    return res.sendStatus(400);
  }
  const [node, key, file] = [req.params[0], req.params[1], req.params[2]];
  const target = `https://${node}.music.126.net/${key}/${file}?param=${size[0]}`;
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  try {
    const response = await fetch(target, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      redirect: 'error',
    });
    const type = (response.headers.get('content-type') || '').split(';')[0].toLowerCase();
    if (!response.ok || !imageTypes.has(type) || Number(response.headers.get('content-length')) > maxBytes) {
      controller.abort();
      return res.sendStatus(response.status === 404 ? 404 : 502);
    }
    // Check size before sending headers so a truncated image is never cached as a success.
    let length = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > maxBytes) {
        controller.abort();
        return res.sendStatus(502);
      }
      chunks.push(chunk);
    }
    if (!length) return res.sendStatus(502);
    res.set({
      'Content-Type': type === 'image/jpg' ? 'image/jpeg' : type,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    }).send(Buffer.concat(chunks, length));
  } catch {
    if (!res.destroyed) res.sendStatus(502);
  }
});
artwork.use((_req, res) => res.sendStatus(404));
module.exports = artwork;
