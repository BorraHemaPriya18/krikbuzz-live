import { config } from './config.js';
import { callLlm } from './ai.js';

export class SlidingWindowRateLimiter {
  constructor(maxMessages = 5, windowMs = 10_000) {
    this.maxMessages = maxMessages;
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  check(key, now = Date.now()) {
    const cutoff = now - this.windowMs;
    const prev = this.buckets.get(key) || [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= this.maxMessages) {
      const oldest = active[0];
      const retryAfterMs = Math.max(200, oldest + this.windowMs - now);
      this.buckets.set(key, active);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }

    active.push(now);
    this.buckets.set(key, active);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxMessages - active.length),
      retryAfterSec: 0,
    };
  }
}

export const chatRateLimiter = new SlidingWindowRateLimiter(
  config.chatRateLimit.maxMessages,
  config.chatRateLimit.windowMs
);

// Normalize common leetspeak evasions before checking moderation rules
function normalizeForModeration(input) {
  return String(input || '')
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1!|]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/\s+/g, ' ')
    .trim();
}

const ABUSIVE_RULES = [
  {
    reason: 'Profanity or abusive language',
    pattern: /\b(fuck(?:er|ing|ed|s)?|motherfuck(?:er|ing)?|shit(?:ty|head)?|bitch(?:es)?|asshole|bastard|dickhead|cunt|slut|whore|chutiya|madarchod|bhenchod|bhosdike|harami|randi|gandu)\b/i,
  },
  {
    reason: 'Severe harassment or personal attack',
    pattern: /\b(idiot|moron|stupid\s+(?:fan|idiot|loser)|loser\s+die|go\s+die|kill\s+yourself|kys|shut\s+the\s+hell\s+up|you\s+are\s+trash|hate\s+you)\b/i,
  },
  {
    reason: 'Hate speech or slur',
    pattern: /\b(nigger|faggot|retard(?:ed)?|kike|spic|chink|terrorist\s+scum)\b/i,
  },
  {
    reason: 'Violent threat',
    pattern: /\b(i\s+will\s+kill\s+you|i'?ll\s+murder|beat\s+you\s+up|shoot\s+you|bomb\s+the\s+stadium)\b/i,
  },
  {
    reason: 'Spam or scam link',
    pattern: /(free\s+crypto|double\s+your\s+money|whatsapp\s+me|telegram\s+@|bit\.ly\/|t\.me\/|win\s+cash\s+now)/i,
  },
];

export function checkRulesModeration(text) {
  const raw = String(text || '').trim();
  const normalized = normalizeForModeration(raw);

  for (const rule of ABUSIVE_RULES) {
    if (rule.pattern.test(raw) || rule.pattern.test(normalized)) {
      return { flagged: true, reason: rule.reason, provider: 'rules' };
    }
  }

  // Excessive shouting / repeated char spam
  if (/(.)\1{9,}/.test(raw)) {
    return { flagged: true, reason: 'Excessive repeated characters (spam)', provider: 'rules' };
  }

  return { flagged: false, reason: null, provider: 'rules' };
}

export async function moderateChatMessage(text) {
  // Fast deterministic rule check first
  const local = checkRulesModeration(text);
  if (local.flagged) return local;

  // Optional LLM moderation for subtle abuse / toxicity
  const llm = await callLlm({
    system:
      'You are a strict live sports chat moderator. Flag harassment, slurs, profanity, hate speech, threats, sexual abuse, or scam spam. Allow normal passionate cricket banter like "what a shot!", "poor bowling", "that umpire call was tough", "lets go MUM!". Respond ONLY with JSON: {"flagged":true|false,"reason":"short reason or empty"}.',
    user: `Message: "${String(text).slice(0, 400)}"`,
    temperature: 0,
    maxTokens: 60,
  });

  if (llm) {
    try {
      const m = llm.text.match(/\{[\s\S]*\}/);
      if (m) {
        const parsed = JSON.parse(m[0]);
        if (parsed.flagged === true) {
          return {
            flagged: true,
            reason: String(parsed.reason || 'Message flagged by AI moderation'),
            provider: llm.provider,
          };
        }
      }
    } catch {
      // keep clean result
    }
  }

  return { flagged: false, reason: null, provider: llm ? llm.provider : 'rules' };
}
