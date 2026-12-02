const relayEnabled =
  !process.env.IS_ELECTRON && process.env.VUE_APP_ARTWORK_RELAY === '1';

export const defaultAvatar = '/img/avatar-placeholder.svg';
const defaultCover = '/img/cover-placeholder.svg';

// Keep paths deterministic so artwork from previously saved library data works too.
export function artworkUrl(source, size, fallback = defaultCover) {
  if (!source) return fallback;
  const secure = source.replace(/^http:/i, 'https:');
  let url;
  try {
    url = new URL(secure, window.location.href);
  } catch {
    return fallback;
  }
  if (size) url.searchParams.set('param', size);
  const host = /^(p[0-9]{1,2})\.music\.126\.net$/.exec(url.hostname);
  if (
    relayEnabled &&
    host &&
    url.protocol === 'https:' &&
    /^\/[\w=-]{1,128}\/\d{1,24}\.(?:jpe?g|png|webp|gif)$/i.test(url.pathname)
  ) {
    const dimensions = url.searchParams.get('param') || '512y512';
    return (
      '/artwork/' +
      host[1] +
      url.pathname +
      '?param=' +
      encodeURIComponent(dimensions)
    );
  }
  return url.href;
}

export function recoverArtwork(event) {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;
  const source = image.getAttribute('src');
  if (!source || !relayEnabled) return;
  const url = new URL(image.src);
  if (
    !/^p[0-9]{1,2}\.music\.126\.net$/.test(url.hostname) &&
    !(url.origin === location.origin && url.pathname.startsWith('/artwork/'))
  )
    return;
  const fallback = image.classList.contains('avatar')
    ? defaultAvatar
    : defaultCover;
  const relay = artworkUrl(image.src);
  image.src =
    relay.startsWith('/artwork/') && url.origin !== location.origin
      ? relay
      : fallback;
}
