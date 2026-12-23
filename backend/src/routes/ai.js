const express = require('express');
const rateLimit = require('express-rate-limit');
const { protect } = require('../middleware/auth');
const { ask, AiNotConfigured, AiUpstreamError } = require('../services/ai/assistant');

/*
  POST /api/ai/ask  { message, history?: [{ role: 'user'|'assistant', text }] }
  -> { status, data: { reply, navigate?: { href, title }, blocks: [...] } }

  The AI-mode assistant. It reads only what the caller's login may read (see
  services/ai/tools.js). 503 AI_NOT_CONFIGURED when no ANTHROPIC_API_KEY is set,
  so the app can fall back to its built-in page matching.
*/
const router = express.Router();
router.use(protect);

// Each question can cost an LLM call: keep one login from running up the bill.
router.use(rateLimit({
  windowMs: 60_000,
  limit: 20,
  keyGenerator: (req) => String(req.user?._id || req.ip),
  standardHeaders: true,
  legacyHeaders: false,
  message: { status: 'error', code: 'AI_RATE_LIMITED', message: 'Too many questions. Wait a minute and try again.' }
}));

router.post('/ask', async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 500) : '';
  if (!message) return res.status(400).json({ status: 'error', message: 'Say or type something to ask.' });

  const history = (Array.isArray(req.body.history) ? req.body.history : [])
    .slice(-6)
    .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string' && h.text.trim())
    .map((h) => ({ role: h.role, content: h.text.trim().slice(0, 500) }));
  // The API needs the conversation to start with the user and alternate.
  while (history.length && history[0].role !== 'user') history.shift();
  const turns = history.filter((h, i) => i === 0 || h.role !== history[i - 1].role);

  try {
    const data = await ask(req.user, message, turns);
    res.json({ status: 'success', data });
  } catch (error) {
    if (error instanceof AiNotConfigured) {
      return res.status(503).json({ status: 'error', code: 'AI_NOT_CONFIGURED', message: 'The assistant is not set up on this server.' });
    }
    console.error('AI ask error:', error instanceof AiUpstreamError ? error.message : error);
    res.status(502).json({ status: 'error', code: 'AI_UNAVAILABLE', message: 'The assistant is unavailable right now. Please try again.' });
  }
});

module.exports = router;
