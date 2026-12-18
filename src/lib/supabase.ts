import { createClient } from '@supabase/supabase-js';

const rawSupabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/^["']|["']$/g, '');
const rawSupabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim().replace(/^["']|["']$/g, '');

let isValidUrl = false;
let parsedUrl = '';
try {
  if (rawSupabaseUrl) {
    const u = new URL(rawSupabaseUrl);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      // Supabase JS appends /rest/v1 automatically; strip trailing /rest/v1 while preserving any custom base path.
      const cleanPath = u.pathname.replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
      parsedUrl = `${u.origin}${cleanPath}`;
      isValidUrl = true;
    }
  }
} catch (e) {
  isValidUrl = false;
}

export const isSupabaseConfigured = Boolean(
  isValidUrl &&
  rawSupabaseAnonKey !== '' &&
  rawSupabaseUrl !== 'your-project-url'
);

let preferServerProxy = false;

function toProxyUrl(inputUrl: string): string | null {
  if (!parsedUrl || typeof window === 'undefined') return null;
  if (!inputUrl.startsWith(parsedUrl)) return null;
  const suffix = inputUrl.slice(parsedUrl.length);
  return `${window.location.origin}/api/supabase-proxy${suffix.startsWith('/') ? suffix : '/' + suffix}`;
}

async function resilientSupabaseFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const proxyUrl = toProxyUrl(urlStr);

  const callProxy = async (directErr?: unknown): Promise<Response> => {
    if (!proxyUrl) {
      throw directErr || new Error('Supabase 网络请求失败 (TypeError: Failed to fetch)');
    }
    const proxyRes = await fetch(proxyUrl, init);
    if (proxyRes.status === 502 || proxyRes.status === 503) {
      let proxyMsg = '';
      try {
        const body = await proxyRes.clone().json();
        if (body?.message) proxyMsg = body.message;
      } catch {
        // ignore JSON parse failure
      }
      if (proxyRes.status === 502 && proxyMsg) {
        throw new Error(proxyMsg);
      }
      if (directErr) {
        throw new Error(
          proxyMsg
            ? `Supabase 云服务连接失败（浏览器直连与服务端代理均不可达）: ${proxyMsg}`
            : `Supabase 云服务连接失败 (Failed to fetch): 请检查网络连接或确认 Supabase 项目未处于暂停状态。`
        );
      }
    }
    return proxyRes;
  };

  if (preferServerProxy && proxyUrl) {
    return callProxy();
  }

  try {
    return await fetch(input, init);
  } catch (err: any) {
    const msg = String(err?.message || err || '');
    const isNetworkError =
      err?.name === 'TypeError' ||
      msg.includes('Failed to fetch') ||
      msg.includes('Load failed') ||
      msg.includes('NetworkError') ||
      msg.includes('fetch');

    if (isNetworkError && proxyUrl) {
      console.warn('[Supabase] 浏览器直连失败，自动切换服务端代理重试:', msg);
      const res = await callProxy(err);
      if (res.status !== 502 && res.status !== 503) {
        preferServerProxy = true;
      }
      return res;
    }
    throw err;
  }
}

// Provide dummy values to prevent createClient from throwing immediately if missing,
// but our apiService will check isSupabaseConfigured before querying.
export const supabase = createClient(
  isSupabaseConfigured ? parsedUrl : 'http://localhost:3000',
  isSupabaseConfigured ? rawSupabaseAnonKey : 'dummy-key',
  {
    global: {
      fetch: resilientSupabaseFetch,
    },
  }
);
