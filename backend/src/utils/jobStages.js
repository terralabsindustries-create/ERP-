/**
 * A business's own production board: stage names, colours, order, hidden stages
 * and extra stages of its own.
 *
 * Job.status stays one of the built-in statuses (utils/jobMetrics.js), because
 * billing, the proof gate and the counts depend on it. An extra stage sits on
 * top of one of them (`base`): a job in it has status = base and
 * boardStage = the stage's key. Deleting the stage leaves the job in `base`.
 */
const { PIPELINE } = require('./jobMetrics');

const MAX_STAGES = 30;
const MAX_LABEL = 40;
const CUSTOM_KEY = /^c_[a-z0-9]{4,20}$/;
const COLOR = /^#[0-9a-f]{6}$/i;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** Checks a submitted stage list. Returns { stages } or { error }. */
function parseStages(input) {
  if (!Array.isArray(input)) return { error: 'Send the stages as a list' };
  if (input.length > MAX_STAGES) return { error: `A board can have at most ${MAX_STAGES} stages` };
  const seen = new Set();
  const stages = [];
  for (const raw of input) {
    const key = text(raw?.key);
    const builtIn = PIPELINE.includes(key);
    if (!builtIn && !CUSTOM_KEY.test(key)) return { error: 'Unknown stage' };
    if (seen.has(key)) return { error: 'A stage is listed twice' };
    seen.add(key);
    const base = builtIn ? key : text(raw.base);
    if (!PIPELINE.includes(base)) return { error: 'Choose which step each new stage belongs to' };
    const label = text(raw.label);
    if (!builtIn && !label) return { error: 'Give every new stage a name' };
    if (label.length > MAX_LABEL) return { error: `Stage names can be at most ${MAX_LABEL} characters` };
    const color = text(raw.color);
    if (color && !COLOR.test(color)) return { error: 'Choose a valid colour' };
    stages.push({ key, base, label, color, hidden: builtIn && raw.hidden === true });
  }
  return { stages };
}

module.exports = { parseStages, MAX_LABEL };
