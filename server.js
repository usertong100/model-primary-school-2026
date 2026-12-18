import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

const envPort = Number(process.env.PORT);
const nginxPort = Number(process.env.NGINX_PORT);
const defaultPort = Number(process.env.DEFAULT_APP_PORT) || 3000;
const PORT = envPort && envPort !== nginxPort ? envPort : defaultPort;
const HOST = '0.0.0.0';

// Load public Firebase web configuration (used by browser SDK & Identity Toolkit token verification)
let firebaseWebConfig = null;
const firebaseConfigPath = path.join(ROOT_DIR, 'firebase-applet-config.json');
try {
  if (fs.existsSync(firebaseConfigPath)) {
    const raw = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));
    firebaseWebConfig = {
      projectId: String(raw.projectId || ''),
      appId: String(raw.appId || ''),
      apiKey: String(raw.apiKey || ''),
      authDomain: String(raw.authDomain || ''),
      firestoreDatabaseId: String(raw.firestoreDatabaseId || ''),
      storageBucket: String(raw.storageBucket || ''),
      messagingSenderId: String(raw.messagingSenderId || ''),
    };
  }
} catch (err) {
  console.warn('Could not read firebase-applet-config.json:', err.message);
}

// --- Server-side Gemini API key pool with automatic failover (never logged or returned) ---
const geminiClients = new Map();

function getGeminiKeyPool() {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEY_BACKUP,
    process.env.GEMINI_API_KEY_BACKUP_2,
  ];
  const seen = new Set();
  const pool = [];
  for (const raw of candidates) {
    const key = typeof raw === 'string' ? raw.trim() : '';
    if (key && !seen.has(key)) {
      seen.add(key);
      pool.push(key);
    }
  }
  return pool;
}

function getGeminiClient(apiKey) {
  if (!geminiClients.has(apiKey)) {
    if (geminiClients.size > 10) geminiClients.clear();
    geminiClients.set(
      apiKey,
      new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      }),
    );
  }
  return geminiClients.get(apiKey);
}

function extractErrorStatus(err) {
  const direct = Number(err?.status || err?.statusCode || err?.error?.code || 0);
  if (direct >= 400 && direct <= 599) return direct;
  const msg = String(err?.message || '');
  if (/API_KEY_INVALID|API key not valid/i.test(msg)) return 400;
  if (/UNAUTHENTICATED|invalid.*credential/i.test(msg)) return 401;
  if (/PERMISSION_DENIED|forbidden/i.test(msg)) return 403;
  if (/RESOURCE_EXHAUSTED|quota|rate.?limit|429/i.test(msg)) return 429;
  if (/UNAVAILABLE|overloaded|503/i.test(msg)) return 503;
  if (/DEADLINE_EXCEEDED|timeout|504/i.test(msg)) return 504;
  return 0;
}

function shouldFailoverToNextKey(err) {
  const status = extractErrorStatus(err);
  if ([401, 403, 429, 500, 502, 503, 504].includes(status)) return true;
  if (status === 400) {
    const msg = String(err?.message || '');
    return /API_KEY_INVALID|API key not valid|expired|suspended|billing/i.test(msg);
  }
  return false;
}

async function createInteractionWithFailover(params) {
  const pool = getGeminiKeyPool();
  if (pool.length === 0) {
    throw Object.assign(
      new Error('មិនទាន់មាន GEMINI_API_KEY នៅលើម៉ាស៊ីនមេទេ។ សូមបន្ថែមក្នុង Settings > Secrets។'),
      { status: 503 },
    );
  }

  let lastErr = null;
  for (let idx = 0; idx < pool.length; idx++) {
    const client = getGeminiClient(pool[idx]);
    const hasMoreKeys = idx < pool.length - 1;
    // If another backup key exists, fail over immediately on quota/auth errors; retry transient 5xx once.
    const maxAttempts = hasMoreKeys ? 1 : 2;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await client.interactions.create(params);
      } catch (err) {
        lastErr = err;
        const status = extractErrorStatus(err);
        if (hasMoreKeys && shouldFailoverToNextKey(err)) {
          console.warn(`Gemini key #${idx + 1}/${pool.length} unavailable (status=${status || 'unknown'}); trying backup key.`);
          break;
        }
        const transient = status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
        if (transient && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 900 * attempt));
          continue;
        }
        if (!hasMoreKeys) throw err;
        break;
      }
    }
  }
  throw lastErr;
}

// --- Explicit public file allowlist ---
const PUBLIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/evaluation', { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/ប្រព័ន្ធវាយតម្លៃស្តង់ដាសាលាបឋមសិក្សាគំរូ ២០២៦.html', { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/public/styles.css', { file: 'public/styles.css', type: 'text/css; charset=utf-8', cache: 'no-cache' }],
  ['/public/utils.js', { file: 'public/utils.js', type: 'application/javascript; charset=utf-8', cache: 'no-cache' }],
  ['/public/firebase-store.js', { file: 'public/firebase-store.js', type: 'application/javascript; charset=utf-8', cache: 'no-cache' }],
  ['/public/modals.js', { file: 'public/modals.js', type: 'application/javascript; charset=utf-8', cache: 'no-cache' }],
  ['/public/archive-view.js', { file: 'public/archive-view.js', type: 'application/javascript; charset=utf-8', cache: 'no-cache' }],
  ['/public/app.js', { file: 'public/app.js', type: 'application/javascript; charset=utf-8', cache: 'no-cache' }],
  ['/public/indicators.json', { file: 'public/indicators.json', type: 'application/json; charset=utf-8', cache: 'no-cache' }],
  ['/public/vendor/jszip.min.js', { file: 'node_modules/jszip/dist/jszip.min.js', type: 'application/javascript; charset=utf-8', cache: 'public, max-age=86400' }],
  ['/report-1-1', { file: 'report 1.1.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/report 1.1.html', { file: 'report 1.1.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/report-2-1-2-2', { file: 'report 2.1 & 2.2.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/report 2.1 & 2.2.html', { file: 'report 2.1 & 2.2.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/verification-1-1.pdf', { file: 'ឯកសារផ្ទៀងផ្ទាត់សម្រាប់ ១.១.pdf', type: 'application/pdf', cache: 'public, max-age=3600' }],
  ['/ឯកសារផ្ទៀងផ្ទាត់សម្រាប់ ១.១.pdf', { file: 'ឯកសារផ្ទៀងផ្ទាត់សម្រាប់ ១.១.pdf', type: 'application/pdf', cache: 'public, max-age=3600' }],
]);

// --- Bounded per-user rate limiter for AI requests (20 per 10 minutes) ---
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 20;
const rateBuckets = new Map();

function checkRateLimit(uid) {
  const now = Date.now();
  if (rateBuckets.size > 1000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (now > v.resetAt) rateBuckets.delete(k);
    }
  }
  const existing = rateBuckets.get(uid);
  if (!existing || now > existing.resetAt) {
    rateBuckets.set(uid, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (existing.count >= RATE_MAX) return false;
  existing.count += 1;
  return true;
}

async function verifyFirebaseIdToken(req) {
  const apiKey = firebaseWebConfig?.apiKey;
  if (!apiKey) {
    throw Object.assign(new Error('Firebase authentication is not configured.'), { status: 503 });
  }
  const authHeader = req.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)$/);
  if (!match) {
    throw Object.assign(new Error('សូមចូលគណនី Google ជាមុនសិន ដើម្បីប្រើមុខងារ AI។'), { status: 401 });
  }
  const idToken = match[1];
  const lookupUrl = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(lookupUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    throw Object.assign(new Error('សម័យប្រើប្រាស់ផុតកំណត់ សូមចូលគណនី Google ម្តងទៀត។'), { status: 401 });
  }
  const data = await resp.json();
  const user = Array.isArray(data.users) ? data.users[0] : null;
  if (!user || !user.localId || user.disabled) {
    throw Object.assign(new Error('គណនីមិនត្រឹមត្រូវ ឬត្រូវបានផ្អាក។'), { status: 401 });
  }
  if (user.emailVerified !== true) {
    throw Object.assign(new Error('សូមប្រើគណនី Google ដែលបានផ្ទៀងផ្ទាត់អ៊ីមែល។'), { status: 403 });
  }
  return { uid: String(user.localId), email: String(user.email || '') };
}

function clampString(val, maxLen) {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function isSafeHttpUrl(raw) {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function sanitizeGeneratedHtml(html) {
  if (typeof html !== 'string') return '';
  let cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<iframe\b[^>]*\/?>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/<base\b[^>]*\/?>/gi, '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\b(href|src|action|formaction)\s*=\s*(["'])\s*(javascript|vbscript|data:text\/html)[\s\S]*?\2/gi, '$1="#"')
    .replace(/\b(href|src|action|formaction)\s*=\s*(javascript|vbscript|data:text\/html)[^\s>]*/gi, '$1="#"');

  if (cleaned.length > 240000) {
    cleaned = cleaned.slice(0, 240000);
  }
  return cleaned.trim();
}

function extractGroundedSources(interaction) {
  const byUrl = new Map();
  const add = (url, title) => {
    if (!isSafeHttpUrl(url)) return;
    const cleanUrl = url.trim().slice(0, 1000);
    if (byUrl.has(cleanUrl)) return;
    let fallbackTitle = cleanUrl;
    try {
      fallbackTitle = new URL(cleanUrl).hostname;
    } catch {
      fallbackTitle = cleanUrl;
    }
    const cleanTitle = clampString(title || fallbackTitle, 200) || fallbackTitle;
    byUrl.set(cleanUrl, { url: cleanUrl, title: cleanTitle });
  };

  for (const step of interaction?.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url) {
              add(ann.url, ann.title);
            }
          }
        }
      }
    } else if (step.type === 'google_search_result' && Array.isArray(step.result)) {
      for (const item of step.result) {
        if (item?.url) add(item.url, item.title);
      }
    }
  }
  return Array.from(byUrl.values()).slice(0, 10);
}

function extractHtmlBlock(text) {
  if (!text) return '';
  const fenced = text.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const docMatch = text.match(/<!DOCTYPE\s+html[\s\S]*<\/html>/i);
  if (docMatch) return docMatch[0].trim();
  const htmlMatch = text.match(/<html[\s\S]*<\/html>/i);
  if (htmlMatch) return htmlMatch[0].trim();
  return '';
}

function extractTaggedField(text, tag, maxLen) {
  const re = new RegExp(`^${tag}\\s*:\\s*(.+)$`, 'im');
  const m = text.match(re);
  return m ? clampString(m[1], maxLen) : '';
}

const TEMPLATE_GUIDANCE = Object.freeze({
  report: 'ទម្រង់របាយការណ៍ផ្លូវការ៖ មានក្បាលលិខិតរដ្ឋបាល សេចក្តីផ្តើម តារាងស្ថិតិ/ទិន្នន័យសំខាន់ៗ ការវិភាគលទ្ធផលធៀបនឹងមធ្យោបាយផ្ទៀងផ្ទាត់ បញ្ហាប្រឈម ទិសដៅ/សំណូមពរ និងកន្លែងចុះហត្ថលេខា (អ្នករៀបចំ / នាយកសាលា)។',
  checklist: 'បញ្ជីផ្ទៀងផ្ទាត់ / តារាងស្ថិតិ៖ មានតារាងលម្អិតដែលរាយចំណុចផ្ទៀងផ្ទាត់នីមួយៗ ប្រអប់គូសធីក (មាន/មិនមាន/កំពុងរៀបចំ) ជួរឈរលេខសម្គាល់ឯកសារភស្តុតាង កាលបរិច្ឆេទ អ្នកទទួលខុសត្រូវ ផ្សេងៗ និងតារាងបូកសរុបចំនួន។',
  minutes: 'កំណត់ហេតុប្រជុំ / ផែនការសកម្មភាព៖ មានកាលបរិច្ឆេទ ទីកន្លែង ប្រធានអង្គប្រជុំ សមាសភាពចូលរួម របៀបវារៈ ខ្លឹមសារពិភាក្សាតាមចំណុចផ្ទៀងផ្ទាត់ សេចក្តីសម្រេច តារាងផែនការសកម្មភាព (សកម្មភាព/ពេលវេលា/អ្នកទទួលខុសត្រូវ/លទ្ធផលរំពឹង) និងហត្ថលេខា។',
  letter: 'លិខិតបញ្ជាក់ / ទម្រង់សង្ខេប៖ មានលេខលិខិត កម្មវត្ថុ យោង សេចក្តីបញ្ជាក់ខ្លីច្បាស់លាស់ភ្ជាប់ដោយចំណុចផ្ទៀងផ្ទាត់សង្ខេប តារាងភស្តុតាងភ្ជាប់មកជាមួយ និងត្រា/ហត្ថលេខានាយកសាលា។',
});

app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use('/api', express.json({ limit: '100kb' }));

app.post('/api/ai/documents', async (req, res) => {
  try {
    const user = await verifyFirebaseIdToken(req);

    if (!checkRateLimit(user.uid)) {
      res.status(429).json({ error: 'អ្នកបានប្រើមុខងារ AI ច្រើនដងពេកក្នុងរយៈពេលខ្លី។ សូមរង់ចាំបន្តិចរួចព្យាយាមម្តងទៀត។' });
      return;
    }

    if (getGeminiKeyPool().length === 0) {
      res.status(503).json({ error: 'មិនទាន់មាន GEMINI_API_KEY នៅលើម៉ាស៊ីនមេទេ។ សូមបន្ថែមក្នុង Settings > Secrets។' });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const mode = body.mode === 'generate' ? 'generate' : body.mode === 'search' ? 'search' : null;
    if (!mode) {
      res.status(400).json({ error: 'Invalid mode. Use "search" or "generate".' });
      return;
    }

    const standardName = clampString(body.standardName, 250);
    const indicatorId = clampString(body.indicatorId, 30);
    const indicatorName = clampString(body.indicatorName, 400);
    const userQuery = clampString(body.query, 500);
    const schoolName = clampString(body.schoolName, 200) || 'សាលាបឋមសិក្សា ....................................';
    const academicYear = clampString(body.academicYear, 40) || '២០២៥-២០២៦';
    const siteFocus = ['all', 'moeys', 'plp', 'schools'].includes(body.siteFocus) ? body.siteFocus : 'all';
    const docTemplate = Object.prototype.hasOwnProperty.call(TEMPLATE_GUIDANCE, body.docTemplate) ? body.docTemplate : 'report';

    const cleanList = (arr) =>
      Array.isArray(arr)
        ? arr.filter((x) => typeof x === 'string').slice(0, 15).map((x) => clampString(x, 400)).filter(Boolean)
        : [];

    const allVerifications = cleanList(body.verificationItems);
    const selectedVerifications = cleanList(body.selectedVerifications);
    const targetVerifications = selectedVerifications.length > 0 ? selectedVerifications : allVerifications;

    if (!indicatorName && !standardName) {
      res.status(400).json({ error: 'standardName or indicatorName is required.' });
      return;
    }

    const focusGuidance = {
      all: 'ក្រសួងអប់រំ យុវជន និងកីឡា (moeys.gov.kh), ថ្នាលបឋម PLP, ក្រសួង/ស្ថាប័នរដ្ឋពាក់ព័ន្ធ (gov.kh), មន្ទីរអប់រំ និងសាលាបឋមសិក្សានានានៅកម្ពុជា',
      moeys: 'គេហទំព័រផ្លូវការរបស់ក្រសួងអប់រំ យុវជន និងកីឡា (moeys.gov.kh)',
      plp: 'ថ្នាលបឋម PLP (plp.moeys.gov.kh), ប្រព័ន្ធ EMIS និងស្ថាប័នអប់រំរដ្ឋ',
      schools: 'សាលាបឋមសិក្សាគំរូ និងមន្ទីរ/ការិយាល័យអប់រំ យុវជន និងកីឡានានានៅកម្ពុជា',
    }[siteFocus];

    const verificationBlock = targetVerifications.length
      ? targetVerifications.map((v, i) => `${i + 1}. ${v}`).join('\n')
      : 'មិនមានបញ្ជីជាក់លាក់ (សូមផ្តោតលើឯកសារផ្ទៀងផ្ទាត់សំខាន់ៗនៃស្តង់ដា/សូចនាករនេះ)';

    const contextHeader = [
      standardName ? `ស្តង់ដា៖ ${standardName}` : '',
      indicatorName ? `សូចនាករ៖ ${indicatorId ? `${indicatorId} ` : ''}${indicatorName}` : '',
    ].filter(Boolean).join('\n');

    if (mode === 'search') {
      const systemInstruction = [
        'អ្នកជាជំនួយការរដ្ឋបាលអប់រំជំនាញផ្នែកស្តង់ដាសាលាបឋមសិក្សាគំរូ នៃក្រសួងអប់រំ យុវជន និងកីឡា (MoEYS) កម្ពុជា។',
        'ភារកិច្ចចម្បងរបស់អ្នកគឺផ្តោតលើ «មធ្យោបាយផ្ទៀងផ្ទាត់» (Means of Verification) ដែលអ្នកប្រើបានជ្រើសរើស។',
        'ប្រើ Google Search ដើម្បីស្វែងរកឯកសារផ្លូវការ សេចក្តីណែនាំ ទម្រង់របាយការណ៍ តារាងស្ថិតិ គំរូលិខិត ឬប្រភពពិតប្រាកដដែលឆ្លើយតបផ្ទាល់នឹងមធ្យោបាយផ្ទៀងផ្ទាត់នីមួយៗ។',
        'ឆ្លើយជាភាសាខ្មែរច្បាស់លាស់ រៀបរាប់ជាចំណុច (ប្រហែល 180-350 ពាក្យ)៖',
        '1. សង្ខេបឯកសារ/ប្រភពដែលរកឃើញពីគេហទំព័រក្រសួង ស្ថាប័ន ឬសាលានានា ដោយផ្គូផ្គងតាមចំណុចមធ្យោបាយផ្ទៀងផ្ទាត់',
        '2. បញ្ជីភស្តុតាងជាក់ស្តែង និងទម្រង់ដែលសាលាគួររៀបចំទុកក្នុងថតឯកសារ (PDF/Word/Excel/HTML) ដើម្បីឆ្លងការវាយតម្លៃ',
        'កុំប្រឌិត URL ឬអះអាងអំពីឯកសារដែលមិនមានក្នុងលទ្ធផលស្វែងរក។',
      ].join('\n');

      const input = [
        contextHeader,
        `មធ្យោបាយផ្ទៀងផ្ទាត់ដែលត្រូវផ្តោត (ចំនួន ${targetVerifications.length})៖\n${verificationBlock}`,
        `ប្រភពអាទិភាពសម្រាប់ស្វែងរក៖ ${focusGuidance}`,
        userQuery ? `ពាក្យគន្លឹះ ឬសំណើបន្ថែម៖ ${userQuery}` : '',
        'សូមស្វែងរកឯកសារគំរូ សេចក្តីណែនាំ ឬទម្រង់របាយការណ៍ពាក់ព័ន្ធ (PDF, Word, Excel, ទំព័រគេហទំព័រ) ដែលឆ្លើយតបនឹងមធ្យោបាយផ្ទៀងផ្ទាត់ខាងលើ ហើយសង្ខេបជាភាសាខ្មែរ។',
      ].filter(Boolean).join('\n\n');

      const interaction = await createInteractionWithFailover({
        model: 'gemini-4-hydrogen',
        input,
        system_instruction: systemInstruction,
        tools: [{ type: 'google_search' }],
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const summary = clampString(interaction.output_text || '', 6000);
      const sources = extractGroundedSources(interaction);
      res.json({ mode: 'search', summary, sources });
      return;
    }

    // mode === 'generate'
    const systemInstruction = [
      'អ្នកជាអ្នកជំនាញរៀបចំឯកសាររដ្ឋបាល និងឯកសារផ្ទៀងផ្ទាត់ស្តង់ដាសាលាបឋមសិក្សាគំរូ នៃក្រសួងអប់រំ យុវជន និងកីឡា (MoEYS) កម្ពុជា។',
      'ដំបូងសូមប្រើ Google Search ដើម្បីពិនិត្យទម្រង់ និងសេចក្តីណែនាំពាក់ព័ន្ធពីក្រសួងអប់រំ ឬសាលានានា។',
      'បន្ទាប់មកសូមផលិតឯកសារ HTML ពេញលេញមួយដែលផ្តោតផ្ទាល់លើ «មធ្យោបាយផ្ទៀងផ្ទាត់» ដែលអ្នកប្រើបានជ្រើសរើស — ចំណុចផ្ទៀងផ្ទាត់នីមួយៗត្រូវមានផ្នែក ឬជួរតារាងជាក់ស្តែងសម្រាប់បំពេញទិន្នន័យ និងគូសផ្ទៀងផ្ទាត់។',
      `ប្រភេទទម្រង់ដែលត្រូវបង្កើត៖ ${TEMPLATE_GUIDANCE[docTemplate]}`,
      'ទម្រង់ចម្លើយត្រូវតែមាន៖',
      'TITLE: <ចំណងជើងខ្លីជាភាសាខ្មែរ <= 150 តួអក្សរ>',
      'SUMMARY: <សេចក្តីសង្ខេបខ្លី 1-2 ប្រយោគជាភាសាខ្មែរ <= 400 តួអក្សរ>',
      'បន្ទាប់មកដាក់កូដ HTML ពេញលេញក្នុងប្លុក ```html ... ```។',
      'លក្ខខណ្ឌតឹងរ៉ឹងសម្រាប់ HTML៖',
      '- ត្រូវចាប់ផ្តើមដោយ <!DOCTYPE html><html lang="km">',
      '- ប្រើពុម្ពអក្សរ Noto Sans Khmer និង Battambang (ពី Google Fonts) ជាមួយ fallback sans-serif',
      '- មានក្បាលលិខិតផ្លូវការ៖ ព្រះរាជាណាចក្រកម្ពុជា / ជាតិ សាសនា ព្រះមហាក្សត្រ និងក្រសួងអប់រំ យុវជន និងកីឡា / មន្ទីរអប់រំ / ការិយាល័យអប់រំ / ឈ្មោះសាលា',
      '- មានតារាងបំពេញទិន្នន័យ និងបញ្ជីផ្ទៀងផ្ទាត់ដែលឆ្លុះបញ្ចាំងគ្រប់ចំណុចមធ្យោបាយផ្ទៀងផ្ទាត់ដែលបានជ្រើសរើស (ប្រើ <input>/<textarea>/checkbox ឬចន្លោះបំពេញស្អាតៗ អាចកែនិងបោះពុម្ពបាន)',
      '- មាន @media print { ... } សម្រាប់បោះពុម្ពក្រដាស A4 ស្អាត មិនកាត់តារាង',
      '- ហាមដាច់ខាតកុំដាក់ <script>, <iframe>, <object>, <embed>, ឬ inline event handlers (ដូចជា onclick, onload)។ ប្រើតែ HTML និង <style> ប៉ុណ្ណោះ។',
    ].join('\n');

    const input = [
      contextHeader,
      `ឈ្មោះសាលា៖ ${schoolName}`,
      `ឆ្នាំសិក្សា៖ ${academicYear}`,
      `មធ្យោបាយផ្ទៀងផ្ទាត់ដែលត្រូវផ្តោត និងបញ្ចូលក្នុងឯកសារ៖\n${verificationBlock}`,
      `ប្រភពអាទិភាពសម្រាប់យោង៖ ${focusGuidance}`,
      userQuery ? `សំណើពិសេសពីអ្នកប្រើ៖ ${userQuery}` : '',
      'សូមបង្កើតឯកសារ HTML ពេញលេញជាភាសាខ្មែរដែលអាចប្រើជាភស្តុតាងផ្ទៀងផ្ទាត់បានភ្លាម។',
    ].filter(Boolean).join('\n\n');

    const interaction = await createInteractionWithFailover({
      model: 'gemini-4-hydrogen',
      input,
      system_instruction: systemInstruction,
      tools: [{ type: 'google_search' }],
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const rawText = interaction.output_text || '';
    const rawHtml = extractHtmlBlock(rawText);
    const html = sanitizeGeneratedHtml(rawHtml);

    if (!html) {
      res.status(502).json({ error: 'AI មិនអាចបង្កើតទម្រង់ HTML បាននៅពេលនេះទេ។ សូមព្យាយាមម្តងទៀត។' });
      return;
    }

    const fallbackTitle = indicatorName
      ? `ឯកសារផ្ទៀងផ្ទាត់ ${indicatorId} — ${indicatorName}`
      : `ឯកសារផ្ទៀងផ្ទាត់ — ${standardName}`;
    const title = extractTaggedField(rawText, 'TITLE', 200) || clampString(fallbackTitle, 200);
    const summary = extractTaggedField(rawText, 'SUMMARY', 600)
      || clampString(`ទម្រង់ឯកសារផ្ទៀងផ្ទាត់បង្កើតដោយ AI សម្រាប់ ${indicatorId || standardName}`, 600);
    const sources = extractGroundedSources(interaction);

    res.json({ mode: 'generate', title, summary, html, sources });
  } catch (err) {
    const status = extractErrorStatus(err) || Number(err?.status || err?.statusCode || 500);
    if (status === 401 || status === 403 || status === 400 || status === 503) {
      res.status(status).json({ error: err.message || 'សំណើមិនអាចដំណើរការបានទេ។' });
      return;
    }
    if (status === 429) {
      res.status(429).json({ error: 'កូតា Gemini API ត្រូវបានប្រើអស់បណ្តោះអាសន្ន។ សូមបន្ថែម ឬពិនិត្យ GEMINI_API_KEY_BACKUP ក្នុង Settings > Secrets ឬព្យាយាមម្តងទៀតពេលក្រោយ។' });
      return;
    }
    console.error('AI document endpoint error:', err?.message || 'unknown');
    res.status(502).json({ error: 'មានបញ្ហាក្នុងការភ្ជាប់ទៅសេវា AI។ សូមព្យាយាមម្តងទៀត។' });
  }
});

app.get('/firebase-applet-config.json', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!firebaseWebConfig || !firebaseWebConfig.projectId) {
    res.status(404).json({ error: 'Firebase configuration not available.' });
    return;
  }
  res.json(firebaseWebConfig);
});

app.get('/favicon.ico', (_req, res) => {
  const faviconPath = path.join(ROOT_DIR, 'favicon.ico');
  if (fs.existsSync(faviconPath)) {
    res.sendFile('favicon.ico', { root: ROOT_DIR });
    return;
  }
  res.status(204).end();
});

app.get('*', (req, res, next) => {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(req.path);
  } catch {
    res.status(400).send('Bad Request');
    return;
  }

  const entry = PUBLIC_FILES.get(decodedPath);
  if (!entry) {
    res.status(404).send('Not Found');
    return;
  }

  if (entry.type) res.type(entry.type);
  if (entry.cache) res.setHeader('Cache-Control', entry.cache);

  res.sendFile(entry.file, { root: ROOT_DIR }, (err) => {
    if (!err) return;
    if (err.code === 'ECONNABORTED' || err.code === 'EPIPE' || err.code === 'ECONNRESET') {
      return;
    }
    if (!res.headersSent) {
      next(err);
    }
  });
});

app.use((err, req, res, _next) => {
  const status = Number(err?.status || err?.statusCode || 500);
  console.error('Request error:', err?.message || 'unknown');
  if (!res.headersSent) {
    if (req.path.startsWith('/api/')) {
      res.status(status).json({ error: status === 400 ? 'Invalid request payload.' : 'Internal Server Error' });
    } else {
      res.status(status).send(status === 400 ? 'Bad Request' : 'Internal Server Error');
    }
  }
});

const server = app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://localhost:${PORT} (${HOST}:${PORT})`);
});

server.on('error', (err) => {
  console.error(`Server failed to start on ${HOST}:${PORT}:`, err.message);
  process.exit(1);
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down...`);
  server.close(() => process.exit(0));
  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
