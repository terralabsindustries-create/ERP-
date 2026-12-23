/*
  Speech for the assistant, by Sarvam AI (https://docs.sarvam.ai): built for
  Indian languages, with Malayalam as a first-class language for both
  hearing (Saaras speech-to-text, copes with Malayalam/English mixed in one
  sentence) and speaking (Bulbul text-to-speech).

  Needs SARVAM_API_KEY. Optional:
    SARVAM_STT_MODEL   default saaras:v4
    SARVAM_TTS_MODEL   default bulbul:v3
    SARVAM_TTS_SPEAKER default kavya   (must be a speaker of the chosen model)
*/
const BASE = 'https://api.sarvam.ai';

class VoiceNotConfigured extends Error {}
class VoiceUpstreamError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

const configured = () => !!process.env.SARVAM_API_KEY;

/** Malayalam script anywhere in the text → Malayalam; otherwise English. */
const detectLang = (text) => (/[ഀ-ൿ]/.test(String(text || '')) ? 'ml' : 'en');
const CODES = { ml: 'ml-IN', en: 'en-IN', auto: 'unknown' };

async function call(path, init) {
  if (!configured()) throw new VoiceNotConfigured('SARVAM_API_KEY is not set');
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { 'api-subscription-key': process.env.SARVAM_API_KEY, ...(init.headers || {}) },
      signal: AbortSignal.timeout(25_000)
    });
  } catch (e) {
    throw new VoiceUpstreamError(e.message);
  }
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.error?.message || ''; } catch { /* not JSON */ }
    throw new VoiceUpstreamError(detail || `Sarvam returned ${res.status}`, res.status);
  }
  return res.json();
}

/** Audio bytes → { text, lang }. `lang` is the preference: ml | en | auto. */
async function transcribe(buffer, mimeType, lang = 'auto') {
  const form = new FormData();
  const ext = /ogg/.test(mimeType) ? 'ogg' : /mp4|m4a|aac/.test(mimeType) ? 'm4a' : /wav/.test(mimeType) ? 'wav' : 'webm';
  form.append('file', new Blob([buffer], { type: mimeType || 'audio/webm' }), `speech.${ext}`);
  form.append('model', process.env.SARVAM_STT_MODEL || 'saaras:v4');
  form.append('mode', 'transcribe');
  form.append('language_code', CODES[lang] || CODES.auto);
  const data = await call('/speech-to-text', { method: 'POST', body: form });
  const text = String(data.transcript || '').trim();
  return { text, lang: detectLang(text) };
}

/** Plain speakable text: no markdown, links or emoji, and within the API's 2,500-character limit. */
const speakable = (text) =>
  String(text || '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_`#>|~]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2000);

/** Text → { audio: base64 mp3, mime, lang }. */
async function speak(text, lang) {
  const clean = speakable(text);
  if (!clean) throw new VoiceUpstreamError('Nothing to say.');
  const language = lang === 'ml' || lang === 'en' ? lang : detectLang(clean);
  const data = await call('/text-to-speech', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      text: clean,
      language_code: CODES[language],
      model: process.env.SARVAM_TTS_MODEL || 'bulbul:v3',
      speaker: process.env.SARVAM_TTS_SPEAKER || 'kavya',
      output_audio_codec: 'mp3',
      pace: 1
    })
  });
  const audio = data.audios?.[0];
  if (!audio) throw new VoiceUpstreamError('No audio returned.');
  return { audio, mime: 'audio/mpeg', lang: language };
}

module.exports = { configured, transcribe, speak, detectLang, speakable, VoiceNotConfigured, VoiceUpstreamError };
