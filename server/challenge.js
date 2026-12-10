// Harakatlar ketma-ketligini SERVER tanlaydi.
// Brauzer o'zi tanlasa, oson variantlarni qayta-qayta ishlatish mumkin bo'lardi.
const crypto = require('crypto');

const DIRECTIONS = ['up', 'upRight', 'right', 'downRight', 'down', 'downLeft', 'left', 'upLeft'];
const ALL = [...DIRECTIONS, 'smile'];

function pick(arr, n) {
  const pool = [...arr];
  const out = [];
  while (out.length < n && pool.length) {
    const i = crypto.randomInt(pool.length);
    out.push(pool.splice(i, 1)[0]);
  }
  return out;
}

/** rounds × promptsPerRound ta harakat. Har bir seriyada "smile" kamida bir marta. */
function buildChallenge({ rounds = 4, promptsPerRound = 4 } = {}) {
  const script = [];
  const smileRound = crypto.randomInt(rounds);
  for (let r = 0; r < rounds; r++) {
    const prompts = r === smileRound
      ? ['smile', ...pick(DIRECTIONS, promptsPerRound - 1)]
      : pick(ALL, promptsPerRound);
    // "smile" birinchi bo'lib qolmasligi uchun aralashtiramiz
    for (let i = prompts.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [prompts[i], prompts[j]] = [prompts[j], prompts[i]];
    }
    script.push(prompts);
  }
  return script;
}

module.exports = { buildChallenge, ALL };
