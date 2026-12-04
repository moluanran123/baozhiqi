import type { AnccLookupResponse, ScanFieldKey, VisionRecognizeResponse } from '../types';

async function safeParseJson<T>(res: Response): Promise<{ ok: boolean; data?: T; rawPreview?: string }> {
  const text = await res.text();
  try {
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    return { ok: false, rawPreview: text.slice(0, 80) };
  }
}

export async function lookupProductByGtin(gtin: string): Promise<AnccLookupResponse> {
  const clean = gtin.trim();
  if (!/^\d{8,14}$/.test(clean)) {
    return {
      found: false,
      status: 'invalid_code',
      gtin: clean,
      message: '非纯数字或长度不足 8 位，不查商品库',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5500);

  try {
    const res = await fetch('/api/ancc-lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gtin: clean }),
      signal: controller.signal,
    });
    const parsed = await safeParseJson<AnccLookupResponse>(res);
    if (!parsed.ok || !parsed.data) {
      return {
        found: false,
        status: 'error',
        gtin: clean,
        message: `商品库接口响应异常（HTTP ${res.status}，请刷新页面后重试）`,
      };
    }
    return parsed.data;
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        found: false,
        status: 'error',
        gtin: clean,
        message: '商品库连不上（请求超时）',
      };
    }
    const msg = err instanceof Error ? err.message : '网络异常';
    return {
      found: false,
      status: 'error',
      gtin: clean,
      message: `商品库连不上（${msg}）`,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function recognizePackagingFrame(params: {
  imageBase64: string;
  mimeType?: string;
  targetField?: 'all' | ScanFieldKey;
}): Promise<VisionRecognizeResponse> {
  try {
    const res = await fetch('/api/vision-recognize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: params.imageBase64,
        mimeType: params.mimeType || 'image/jpeg',
        targetField: params.targetField || 'all',
      }),
    });
    const parsed = await safeParseJson<VisionRecognizeResponse>(res);
    if (!parsed.ok || !parsed.data) {
      return {
        ok: false,
        error: `AI 识别接口未就绪（HTTP ${res.status}），请刷新页面后重试`,
      };
    }
    if (!res.ok && !parsed.data.error) {
      return { ok: false, error: `AI 识别请求失败（HTTP ${res.status}）` };
    }
    return parsed.data;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '网络异常';
    return { ok: false, error: `AI 识别连不上（${msg}）` };
  }
}
