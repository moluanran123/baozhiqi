import 'dotenv/config';
import express from 'express';
import https from 'https';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const ANCC_TIMEOUT_MS = 4500;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VALID_FIELDS = new Set(['all', 'barcode', 'name', 'shelfLife', 'productionDate', 'expiryDate']);
const MAX_IMAGE_BASE64_LEN = 12 * 1024 * 1024;

// Custom HTTPS agent specifically for ANCC's legacy RSA TLS suite & incomplete certificate chain
const anccHttpsAgent = new https.Agent({
  rejectUnauthorized: false,
  minVersion: 'TLSv1',
  ciphers: 'DEFAULT:@SECLEVEL=0',
  keepAlive: false,
});

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface AnccKvItem {
  key?: string;
  value?: string;
}

interface AnccInfoGroup {
  key?: string;
  value?: AnccKvItem[];
}

interface AnccRawResponse {
  code?: string | number;
  msg?: string;
  message?: string;
  data?: {
    infos?: AnccInfoGroup[];
  };
}

function assembleProductDisplayName(brand: string, name: string, spec: string, netContent: string): string {
  const cleanBrand = brand.trim();
  const cleanName = name.trim();
  const cleanSpec = (spec || netContent || '').trim();

  const parts: string[] = [];

  if (cleanBrand && (!cleanName || !cleanName.toLowerCase().includes(cleanBrand.toLowerCase()))) {
    parts.push(cleanBrand);
  }
  if (cleanName) {
    parts.push(cleanName);
  }

  const currentJoined = parts.join(' ').toLowerCase();
  if (cleanSpec && !currentJoined.includes(cleanSpec.toLowerCase())) {
    parts.push(cleanSpec);
  }

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function parseAnccResponse(gtin: string, raw: AnccRawResponse) {
  const codeStr = String(raw?.code ?? '');
  const infos = Array.isArray(raw?.data?.infos) ? raw.data!.infos! : [];

  if (codeStr !== '0' || infos.length === 0) {
    return {
      found: false,
      status: 'not_found' as const,
      gtin,
      message: '商品库没收录该条码',
    };
  }

  const productMap: Record<string, string> = {};
  const companyMap: Record<string, string> = {};

  for (const group of infos) {
    const groupKey = String(group?.key ?? '').trim();
    const items = Array.isArray(group?.value) ? group.value : [];
    for (const item of items) {
      const k = String(item?.key ?? '').trim();
      const v = String(item?.value ?? '').trim();
      if (!k || !v || v === '无' || v === '-') continue;
      if (groupKey.includes('商品')) {
        productMap[k] = v;
      } else if (groupKey.includes('企业')) {
        companyMap[k] = v;
      } else {
        productMap[k] = productMap[k] || v;
      }
    }
  }

  const productName = productMap['产品名称'] || '';
  const brand = productMap['品牌名称'] || '';
  const spec = productMap['规格'] || '';
  const netContent = productMap['净含量'] || '';
  const rawCategory = productMap['产品分类'] || '';

  const displayName = assembleProductDisplayName(brand, productName, spec, netContent);

  if (!displayName) {
    return {
      found: false,
      status: 'not_found' as const,
      gtin,
      message: '商品库没收录该条码',
    };
  }

  return {
    found: true,
    status: 'ok' as const,
    gtin,
    displayName,
    product: {
      name: productName,
      brand,
      spec: spec || netContent,
      netContent,
      category: rawCategory,
    },
    company: {
      name: companyMap['企业名称'] || '',
      address: companyMap['企业地址'] || '',
      manufacturerCode: companyMap['厂商识别代码'] || '',
      barcodeStatus: companyMap['条码状态'] || '',
    },
  };
}

function queryAnccByGtin(gtin: string): Promise<AnccRawResponse> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({ gtin });
    let settled = false;

    const req = https.request(
      {
        hostname: 'app.ancc.org.cn',
        port: 443,
        path: '/ancc/api/CodeQuery/getProductInfoByGtin',
        method: 'POST',
        agent: anccHttpsAgent,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(payload),
          Accept: 'application/json',
          'User-Agent': 'okhttp/3.12.0',
          versionName: '2.4.5',
          deviceType: '1',
          deviceCode: '0000000000000000',
        },
        timeout: ANCC_TIMEOUT_MS,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(hardTimer);
          const bodyStr = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode && res.statusCode >= 400) {
            reject(new Error(`HTTP ${res.statusCode}`));
            return;
          }
          try {
            const parsed = JSON.parse(bodyStr) as AnccRawResponse;
            resolve(parsed);
          } catch {
            reject(new Error('返回数据非 JSON 格式'));
          }
        });
      }
    );

    const hardTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      req.destroy(new Error('timeout 4.5s'));
    }, ANCC_TIMEOUT_MS);

    req.on('timeout', () => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      req.destroy(new Error('timeout 4.5s'));
    });

    req.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      reject(err);
    });

    req.write(payload);
    req.end();
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Leg 2 of barcode pipeline: ANCC GTIN product lookup proxy
  app.post('/api/ancc-lookup', async (req, res) => {
    const rawGtin = typeof req.body?.gtin === 'string' ? req.body.gtin.trim() : '';

    if (!/^\d{8,14}$/.test(rawGtin)) {
      res.status(400).json({
        found: false,
        status: 'invalid_code',
        gtin: rawGtin,
        message: '非纯数字或长度不足 8 位，不查商品库',
      });
      return;
    }

    const startedAt = Date.now();
    try {
      const anccRaw = await queryAnccByGtin(rawGtin);
      const parsed = parseAnccResponse(rawGtin, anccRaw);
      res.json({
        ...parsed,
        elapsedMs: Date.now() - startedAt,
      });
    } catch (err: unknown) {
      const errObj = err as NodeJS.ErrnoException;
      const code = errObj?.code || '';
      const rawMsg = errObj?.message || '未知网络错误';
      const detail = code && !rawMsg.includes(code) ? `${code}: ${rawMsg}` : rawMsg;
      const formattedDetail = detail.toLowerCase().includes('ssl') || detail.toLowerCase().includes('tls')
        ? `tls: ${detail}`
        : detail;

      res.status(200).json({
        found: false,
        status: 'error',
        gtin: rawGtin,
        message: `商品库连不上（${formattedDetail}）`,
        elapsedMs: Date.now() - startedAt,
      });
    }
  });

  // Live OCR / Field-level re-recognition / Tier-3 AI Vision fallback
  app.post('/api/vision-recognize', async (req, res) => {
    const ai = createGeminiClient();
    if (!ai) {
      // Return 200 JSON so hosting proxy never intercepts 503 with warmup.html
      res.status(200).json({
        ok: false,
        code: 'NO_API_KEY',
        error: 'AI 视觉识别未配置密钥，请在 AI Studio 的 Settings > Secrets 中添加 GEMINI_API_KEY',
      });
      return;
    }

    const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'image/jpeg';
    const targetField = typeof req.body?.targetField === 'string' && VALID_FIELDS.has(req.body.targetField)
      ? req.body.targetField
      : 'all';

    if (!imageBase64 || imageBase64.length > MAX_IMAGE_BASE64_LEN) {
      res.status(400).json({
        ok: false,
        error: '图片为空或体积超过限制',
      });
      return;
    }

    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      res.status(400).json({
        ok: false,
        error: '仅支持 JPEG / PNG / WebP 图片格式',
      });
      return;
    }

    const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');

    const fieldFocusInstruction: Record<string, string> = {
      all: '请识别画面中商品包装上的：条形码数字、商品完整名称（品牌+品名+规格/净含量）、保质期、生产日期、到期日期/此日期前最佳，并标出每个识别到字段的文字框位置。',
      barcode: '请重点识别画面中的商品条形码数字（通常是 8-13 位纯数字，如 69 开头的 EAN-13）。',
      name: '请重点识别包装上的品牌名称、产品名称和净含量/规格，并按「品牌 品名 规格」拼接（不要重复）。',
      shelfLife: '请重点识别包装上的「保质期 / 贮存期 / 有效期」时长（例如 12个月、180天、2年、9个月）。',
      productionDate: '请重点识别包装上的「生产日期 / MFG / PD / 喷码点阵日期 / 钢印压印日期」，统一转为 YYYY-MM-DD。',
      expiryDate: '请重点识别包装上的「到期日期 / 有效期至 / 此日期前最佳 / EXP / BB / Best Before」，统一转为 YYYY-MM-DD。',
    };

    const currentYear = new Date().getFullYear();

    const systemInstruction = `你是「保质期管家」的高精度包装文字与喷码日期视觉识别引擎。
核心要求：
1. 只能根据图片中真实清晰可见的信息填写字段；看不清或画面中没有的字段请返回空字符串 ""，严禁臆测或编造。
2. 特别擅长识别瓶盖/罐底/包装袋边缘的喷码点阵数字、激光压印、弱光斜拍日期（如 20260412、2026/04/12、26.04.12、2026 04 12）。
3. 校验年份合理性：当前年份为 ${currentYear} 年。点阵字体的 2025/2026 容易误看成 2045/2046 或 2086，请仔细结合笔画形状纠偏；常规消费品生产日期通常在 ${currentYear - 4} 至 ${currentYear + 1} 之间。
4. 名称拼接规范：品牌 + 产品名称 + 规格/净含量，已包含的字段不要重复拼。
5. 日期格式统一输出为 YYYY-MM-DD（若只有年月如 2026-08，可输出 2026-08-01）。
6. 保质期格式统一输出为简洁中文（如 12个月、180天、2年）。
7. textBoxes 返回画面中识别到的关键文字框，box 为 [ymin, xmin, ymax, xmax]（0 到 1000 的归一化整数坐标）。`;

    const startedAt = Date.now();
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanBase64,
              },
            },
            {
              text: fieldFocusInstruction[targetField] || fieldFocusInstruction.all,
            },
          ],
        },
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              barcode: {
                type: Type.STRING,
                description: '识别到的商品条形码纯数字（8-14位），没有则为空字符串',
              },
              name: {
                type: Type.STRING,
                description: '拼接后的完整商品名（品牌+名称+规格/净含量），没有则为空字符串',
              },
              brand: {
                type: Type.STRING,
                description: '品牌名称，没有则为空字符串',
              },
              spec: {
                type: Type.STRING,
                description: '规格或净含量（如 220g、500ml），没有则为空字符串',
              },
              shelfLife: {
                type: Type.STRING,
                description: '保质期（如 12个月、180天、2年），没有则为空字符串',
              },
              productionDate: {
                type: Type.STRING,
                description: '生产日期 YYYY-MM-DD，没有则为空字符串',
              },
              expiryDate: {
                type: Type.STRING,
                description: '到期日期 YYYY-MM-DD，没有则为空字符串',
              },
              category: {
                type: Type.STRING,
                description: '分类之一：食品饮料、乳品烘焙、调味粮油、生鲜蔬果、日化个护、医药保健、其他',
              },
              note: {
                type: Type.STRING,
                description: '简短识别备注（如 点阵日期已纠偏 / 画面略模糊）',
              },
              textBoxes: {
                type: Type.ARRAY,
                description: '识别到的关键文字区域框，坐标为 0-1000 归一化 [ymin, xmin, ymax, xmax]',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    field: {
                      type: Type.STRING,
                      description: '对应字段：barcode / name / shelfLife / productionDate / expiryDate / other',
                    },
                    label: {
                      type: Type.STRING,
                      description: '简短中文标签，如 条形码 / 名称 / 生产日期 / 保质期 / 到期日期',
                    },
                    text: {
                      type: Type.STRING,
                      description: '框内识别到的原文',
                    },
                    box: {
                      type: Type.ARRAY,
                      items: { type: Type.INTEGER },
                      description: '[ymin, xmin, ymax, xmax] 0-1000 范围坐标',
                    },
                  },
                },
              },
            },
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = {};
      }

      res.json({
        ok: true,
        targetField,
        elapsedMs: Date.now() - startedAt,
        data: {
          barcode: typeof parsed.barcode === 'string' ? parsed.barcode.trim() : '',
          name: typeof parsed.name === 'string' ? parsed.name.trim() : '',
          brand: typeof parsed.brand === 'string' ? parsed.brand.trim() : '',
          spec: typeof parsed.spec === 'string' ? parsed.spec.trim() : '',
          shelfLife: typeof parsed.shelfLife === 'string' ? parsed.shelfLife.trim() : '',
          productionDate: typeof parsed.productionDate === 'string' ? parsed.productionDate.trim() : '',
          expiryDate: typeof parsed.expiryDate === 'string' ? parsed.expiryDate.trim() : '',
          category: typeof parsed.category === 'string' ? parsed.category.trim() : '',
          note: typeof parsed.note === 'string' ? parsed.note.trim() : '',
          textBoxes: Array.isArray(parsed.textBoxes) ? parsed.textBoxes : [],
        },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'AI 视觉识别请求失败';
      // Return 200 JSON so hosting proxy never intercepts 502 with warmup.html
      res.status(200).json({
        ok: false,
        error: `AI 识别失败（${msg}）`,
        elapsedMs: Date.now() - startedAt,
      });
    }
  });

  // Ensure /api/* errors always return JSON instead of HTML error pages
  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const errObj = err as { status?: number; type?: string; message?: string };
    const status = typeof errObj?.status === 'number' ? errObj.status : 500;
    const msg =
      errObj?.type === 'entity.too.large'
        ? '图片体积过大，请稍微拉远一点重试'
        : errObj?.message || '服务端处理失败';
    res.status(status).json({ ok: false, found: false, status: 'error', error: msg, message: msg });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
