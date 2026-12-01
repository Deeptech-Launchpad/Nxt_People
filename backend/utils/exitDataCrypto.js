/**
 * Symmetric encryption for the Exit Interview workflow's confidential
 * columns (survey answers, panel notes, sensitive flags) — the spec's own
 * requirement to encrypt these three tables at rest, section 11.
 *
 * Deliberately its OWN key (EXIT_DATA_ENCRYPTION_KEY), not a reuse of
 * JWT_SECRET (utils/crypto-vault.js's key) or DOCUMENT_ENCRYPTION_KEY
 * (utils/documentStore.js's key) — rotating either of those for an
 * unrelated reason must never silently re-key or break this data.
 *
 * Fail-safe, not fail-open: unlike documentStore.js (which falls back to
 * plaintext when its key is unset), getKey() here throws. There is no
 * plaintext-fallback path for confidential exit-interview content — a
 * missing key is a deployment error that must surface immediately at the
 * write (encrypt) or read (decrypt) call site, not a silent write of
 * someone's exit interview answers in the clear.
 *
 * Same proven scheme as crypto-vault.js: AES-256-GCM, key = SHA-256 of the
 * configured secret, output "<iv>:<authTag>:<ciphertext>" (hex), so it's a
 * plain string a TEXT column can hold directly.
 */
const crypto = require('crypto');

const ALGO = 'aes-256-gcm';

function getKey() {
  const secret = process.env.EXIT_DATA_ENCRYPTION_KEY;
  if (!secret) throw new Error('EXIT_DATA_ENCRYPTION_KEY is required to read or write Exit Interview confidential data');
  return crypto.createHash('sha256').update(secret).digest();
}

function encrypt(plaintext) {
  if (plaintext == null) return null;
  const key = getKey(); // thrown here, uncaught — a missing key must fail the write, not silently store plaintext
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decrypt(blob) {
  if (!blob) return null;
  const key = getKey(); // thrown here, uncaught — a missing key must fail the read, never read back as "no data"
  try {
    const [ivHex, tagHex, dataHex] = String(blob).split(':');
    if (!ivHex || !tagHex || !dataHex) return null;
    const decipher = crypto.createDecipheriv(ALGO, key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch (err) {
    // Tampered ciphertext / wrong key content (key itself already confirmed
    // present above) — return null rather than throw, so one corrupted row
    // doesn't break an entire list query. Mirrors crypto-vault.js.
    return null;
  }
}

/** JSON-shaped confidential values (e.g. the Section B answer set) — encrypt
 * the serialized form. Callers store the resulting string in a TEXT column,
 * never a native JSONB column, since GCM ciphertext isn't valid JSON. */
function encryptJSON(value) {
  if (value == null) return null;
  return encrypt(JSON.stringify(value));
}

function decryptJSON(blob) {
  const plain = decrypt(blob);
  if (plain == null) return null;
  try { return JSON.parse(plain); } catch { return null; }
}

module.exports = { encrypt, decrypt, encryptJSON, decryptJSON };
