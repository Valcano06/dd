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

/** rounds × promptsPerRound ta harakat.
 *  Birinchi seriya doim "smile" bilan boshlanadi — namunadagi oqim shunday. */
function buildChallenge({ rounds = 4, promptsPerRound = 4 } = {}) {
  const script = [];
  for (let r = 0; r < rounds; r++) {
    if (r === 0) {
      // Kulish birinchi, qolgan yo'nalishlar tasodifiy
      script.push(['smile', ...pick(DIRECTIONS, promptsPerRound - 1)]);
    } else {
      script.push(pick(ALL, promptsPerRound));
    }
  }
  return script;
}

module.exports = { buildChallenge, ALL };
