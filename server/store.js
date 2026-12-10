// Oddiy fayl-ustidagi saqlagich. Ishlab chiqarishda bu o'rniga Postgres/Mongo qo'yiladi.
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const VIDEO_DIR = path.join(DATA_DIR, 'videos');
const INDEX = path.join(DATA_DIR, 'sessions.json');

fs.mkdirSync(VIDEO_DIR, { recursive: true });

let sessions = {};
try { sessions = JSON.parse(fs.readFileSync(INDEX, 'utf8')); } catch { sessions = {}; }

let writing = null;
function persist() {
  // ketma-ket yozish: bir vaqtda ikkita yozuv fayli buzmasin
  writing = (writing || Promise.resolve()).then(
    () => fs.promises.writeFile(INDEX, JSON.stringify(sessions, null, 2))
  ).catch((e) => console.error('saqlashda xato:', e));
  return writing;
}

module.exports = {
  VIDEO_DIR,
  get(id) { return sessions[id] || null; },
  all() { return Object.values(sessions); },
  put(session) { sessions[session.id] = session; return persist().then(() => session); },
  update(id, patch) {
    if (!sessions[id]) return Promise.resolve(null);
    Object.assign(sessions[id], patch);
    return persist().then(() => sessions[id]);
  },
};
