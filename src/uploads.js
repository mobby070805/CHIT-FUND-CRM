// Image uploads: kept on the data volume, checked by their first bytes, never served as public static files.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const multer = require('multer');
const { UPLOADS_DIR } = require('./db');
const { today } = require('./chit');

const MAX = 5 * 1024 * 1024;
// Settings has four pictures (UPI QR, logo, small icon, picture beside the logo) and about 30 fields in one form.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX, files: 6, fields: 80 } });

function imageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

// Returns the stored path relative to UPLOADS_DIR, or null if the file is not a JPEG/PNG/WebP image.
function saveImage(file) {
  if (!file) return null;
  const ext = imageType(file.buffer);
  if (!ext) return null;
  const dir = today().slice(0, 7);
  fs.mkdirSync(path.join(UPLOADS_DIR, dir), { recursive: true });
  const rel = `${dir}/${crypto.randomBytes(12).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, rel), file.buffer);
  return rel;
}

function sendUpload(res, rel) {
  if (!rel || rel.includes('..')) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(UPLOADS_DIR, rel), (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
}

module.exports = { upload, saveImage, sendUpload, imageType };
