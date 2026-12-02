import Cookies from 'js-cookie';
import { logout } from '@/api/auth';
import store from '@/store';

export function setCookies(string) {
  const cookies = string.split(';;');
  cookies.map(cookie => {
    document.cookie = cookie;
    const cookieKeyValue = cookie.split(';')[0].split('=');
    localStorage.setItem(`cookie-${cookieKeyValue[0]}`, cookieKeyValue[1]);
  });
}

export function getCookie(key) {
  return Cookies.get(key) ?? localStorage.getItem(`cookie-${key}`);
}

export function removeCookie(key) {
  Cookies.remove(key);
  localStorage.removeItem(`cookie-${key}`);
}

export async function loadSharedPlayback() {
  if (process.env.VUE_APP_SHARED_PLAYBACK !== '1' || process.env.IS_ELECTRON)
    return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch('/api/shared/status', {
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) return;
    const { enabled, connected, profile } = await response.json();
    const personal =
      store.state.data.loginMode === 'account' && !!getCookie('MUSIC_U');
    const active = Boolean(
      enabled && connected && profile?.userId && !personal
    );
    store.commit('sharedPlayback', { enabled: Boolean(enabled), active });
    if (active) {
      if (store.state.data.user?.userId !== profile.userId) {
        store.commit('updateData', { key: 'likedSongPlaylistID', value: null });
      }
      store.commit('updateData', { key: 'user', value: profile });
    }
  } catch {
    // The ordinary browser session and anonymous player can still start.
  } finally {
    clearTimeout(timer);
  }
}

// MUSIC_U 只有在账户登录的情况下才有
export function isLoggedIn() {
  return store.state.sharedPlayback.active || !!getCookie('MUSIC_U');
}

// 账号登录
export function isAccountLoggedIn() {
  return (
    store.state.sharedPlayback.active ||
    (!!getCookie('MUSIC_U') && store.state.data.loginMode === 'account')
  );
}

// 用户名搜索（用户数据为只读）
export function isUsernameLoggedIn() {
  return store.state.data.loginMode === 'username';
}

// 账户登录或者用户名搜索都判断为登录，宽松检查
export function isLooseLoggedIn() {
  return isAccountLoggedIn() || isUsernameLoggedIn();
}

export function doLogout() {
  if (store.state.sharedPlayback.active) return;
  logout();
  removeCookie('MUSIC_U');
  removeCookie('__csrf');
  // 更新状态仓库中的用户信息
  store.commit('updateData', { key: 'user', value: {} });
  // 更新状态仓库中的登录状态
  store.commit('updateData', { key: 'loginMode', value: null });
  // 更新状态仓库中的喜欢列表
  store.commit('updateData', { key: 'likedSongPlaylistID', value: undefined });
}
