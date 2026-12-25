import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function toInt(val, fallback) {
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  port: toInt(process.env.PORT, 4000),
  host: process.env.HOST || '0.0.0.0',
  jwtSecret: process.env.JWT_SECRET || 'dev-krikbuzz-live-secret-change-in-prod',
  dbPath: process.env.DB_PATH || path.resolve(__dirname, '../../data/krikbuzz.db'),
  demoBallIntervalMs: Math.min(3000, Math.max(400, toInt(process.env.DEMO_BALL_INTERVAL_MS, 2500))),
  enableSimulator: process.env.ENABLE_SIMULATOR !== 'false',
  demoOversPerInnings: Math.min(20, Math.max(2, toInt(process.env.DEMO_OVERS_PER_INNINGS, 6))),
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || 'Admin@123',
  fanEmail: (process.env.FAN_EMAIL || 'fan@krikbuzz.live').toLowerCase(),
  fanPassword: process.env.FAN_PASSWORD || 'Fan@123',
  redisUrl: process.env.REDIS_URL || '',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  ai: {
    geminiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    groqKey: process.env.GROQ_API_KEY || '',
    groqModel: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
    openrouterKey: process.env.OPENROUTER_API_KEY || '',
    openrouterModel: process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-001',
    openaiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  },
  chatRateLimit: {
    maxMessages: toInt(process.env.CHAT_RATE_MAX, 5),
    windowMs: toInt(process.env.CHAT_RATE_WINDOW_MS, 10_000),
  },
};

export function hasLlmProvider() {
  const { geminiKey, groqKey, openrouterKey, openaiKey } = config.ai;
  return Boolean(geminiKey || groqKey || openrouterKey || openaiKey);
}
