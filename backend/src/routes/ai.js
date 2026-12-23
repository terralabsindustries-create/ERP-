const express = require('express');
const rateLimit = require('express-rate-limit');
const { protect } = require('../middleware/auth');
const { ask, AiNotConfigured, AiUpstreamError } = require('../services/ai/assistant');
const { execute } = require('../services/ai/actions');
const sarvam = require('../services/ai/sarvam');

/*
  The AI-mode assistant.

  GET  /api/ai/status      -> { assistant, voice }  what this server has set up
  POST /api/ai/ask         { message, history?, lang? }  -> { reply, lang, navigate?, blocks }
  POST /api/ai/confirm     { token }  runs an action the person approved
  POST /api/ai/transcribe  raw audio body (?lang=ml|en|auto) -> { text, lang }
  POST /api/ai/speak       { text, lang? } -> { audio (base64 mp3), mime, lang }

  It reads only what the caller's login may read (services/ai/tools.js) and
  changes nothing without an explicit confirmation (services/ai/actions.js).
  503 AI_NOT_CONFIGURED / VOICE_NOT_CONFIGURED when a key is missing, so the
  app falls back to its built-in matching and the browser's own voice.
*/
const router = express.Router();
router.use(protect);

const limiter = (limit, code) => rateLimit({
  windowMs: 60_000,
  limit,
  keyGenerator: (req) => String(req.user?._id || req.ip),
  standardHeaders: true,
  legacyHeaders: false,
  message: { status: 'error', code, message: 'Too many requests. Wait a minute and try again.' }
});
// Each of these can cost money with an outside service: keep one login from running up the bill.
const askLimit = limiter(20, 'AI_RATE_LIMITED');
const voiceLimit = limiter(60, 'AI_RATE_LIMITED');

const LANGS = ['ml', 'en', 'auto'];
const langOf = (v) => (LANGS.includes(v) ? v : 'auto');

router.get('/status', (req, res) => {
  res.json({ status: 'success', data: { assistant: !!process.env.ANTHROPIC_API_KEY, voice: sarvam.configured() } });
});

router.post('/ask', askLimit, async (req, res) => {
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
    const data = await ask(req.user, message, turns, langOf(req.body.lang));
    res.json({ status: 'success', data });
  } catch (error) {
    if (error instanceof AiNotConfigured) {
      return res.status(503).json({ status: 'error', code: 'AI_NOT_CONFIGURED', message: 'The assistant is not set up on this server.' });
    }
    console.error('AI ask error:', error instanceof AiUpstreamError ? error.message : error);
    res.status(502).json({ status: 'error', code: 'AI_UNAVAILABLE', message: 'The assistant is unavailable right now. Please try again.' });
  }
});

router.post('/confirm', voiceLimit, async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token : '';
  if (!token) return res.status(400).json({ status: 'error', message: 'Nothing to confirm.' });
  const result = await execute(req.user, token, {
    origin: `http://127.0.0.1:${req.socket.localPort}`,
    authorization: req.headers.authorization
  });
  res.json({ status: 'success', data: result });
});

// Audio arrives as the raw request body (the browser's recording), not JSON or a form.
router.post('/transcribe', voiceLimit, express.raw({ type: ['audio/*', 'video/webm', 'application/octet-stream'], limit: '8mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length < 200) {
    return res.status(400).json({ status: 'error', message: 'No audio received.' });
  }
  try {
    const out = await sarvam.transcribe(req.body, String(req.headers['content-type'] || '').split(';')[0], langOf(req.query.lang));
    res.json({ status: 'success', data: out });
  } catch (error) {
    if (error instanceof sarvam.VoiceNotConfigured) {
      return res.status(503).json({ status: 'error', code: 'VOICE_NOT_CONFIGURED', message: 'Voice is not set up on this server.' });
    }
    console.error('AI transcribe error:', error.message);
    res.status(502).json({ status: 'error', code: 'VOICE_UNAVAILABLE', message: 'Could not understand the audio. Please try again.' });
  }
});

router.post('/speak', voiceLimit, async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  if (!text.trim()) return res.status(400).json({ status: 'error', message: 'Nothing to say.' });
  try {
    const out = await sarvam.speak(text, req.body.lang);
    res.json({ status: 'success', data: out });
  } catch (error) {
    if (error instanceof sarvam.VoiceNotConfigured) {
      return res.status(503).json({ status: 'error', code: 'VOICE_NOT_CONFIGURED', message: 'Voice is not set up on this server.' });
    }
    console.error('AI speak error:', error.message);
    res.status(502).json({ status: 'error', code: 'VOICE_UNAVAILABLE', message: 'Could not generate speech. Please try again.' });
  }
});

module.exports = router;
