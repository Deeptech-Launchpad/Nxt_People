const fs = require('fs');
const path = require('path');
const { EMPLOYEE_ROOT, ROOT, ensureFolder, safeName } = require('./documentStore');

/* Profile photos live in the employee's own folder, beside their documents:
 *
 *   uploads/employees/ANXT220004_Rajkumar_Duraipandi_R/ANXT220004_Profile-Photo.jpg
 *
 * One fixed name per person, so a re-upload replaces the file instead of
 * leaving the old one behind. Unlike the documents next to it, the photo is
 * NOT encrypted: an <img> cannot send a token, so it is served publicly by
 * servePublicPhoto below — and that route answers for this one filename shape
 * only, never for anything else in the folder. The URL carries ?v= so a
 * browser holding the previous picture fetches the new one. */

const STEM = 'Profile-Photo';

const idPart = (employeeId) => safeName(employeeId || 'unknown', 'unknown').replace(/\.+$/, '');
const photoNameFor = (employeeId, ext) => `${idPart(employeeId)}_${STEM}${ext}`;

const isPhotoName = (name) => /^[A-Za-z0-9-]+_Profile-Photo\.(jpg|jpeg|png|webp|gif)$/.test(name);

/* The bytes decide, not the filename: a page of HTML renamed to .jpg must not
 * become somebody's face, or replace the photo they already have. */
function extensionFor(buffer) {
  const b = buffer || Buffer.alloc(0);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return '.jpg';
  if (b.slice(0, 4).toString('hex') === '89504e47') return '.png';
  if (b.slice(0, 3).toString() === 'GIF') return '.gif';
  if (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return '.webp';
  return null;
}

function removeOtherPhotos(dir, keep, employeeId) {
  const prefix = `${idPart(employeeId)}_${STEM}.`;
  for (const f of fs.readdirSync(dir)) {
    if (f !== keep && f.startsWith(prefix) && isPhotoName(f)) {
      try { fs.unlinkSync(path.join(dir, f)); } catch { /* already gone */ }
    }
  }
}

/* Files from before photos moved into the folders. Only ever under
 * uploads/photos/, so a crafted photo_url cannot point this at anything else. */
function removeLegacyPhoto(url) {
  const clean = String(url || '').split('?')[0];
  if (!clean.startsWith('/uploads/photos/')) return;
  const resolved = path.resolve(path.join(ROOT, clean.slice('/uploads/'.length)));
  if (!resolved.startsWith(path.resolve(path.join(ROOT, 'photos')) + path.sep)) return;
  fs.unlink(resolved, () => {});
}

async function loadEmployee(db, id) {
  const r = await db.query(
    `SELECT id, employee_id, first_name, last_name, photo_url, document_folder
       FROM employees WHERE id = $1`, [id]);
  return r.rows[0] || null;
}

/* Write the photo into the person's folder and point photo_url at it.
 * Returns the new URL. The file is written under a temporary name and
 * renamed, so a half-written image is never what gets served. */
async function saveProfilePhoto(db, employeeUuid, buffer, originalName) {
  const ext = extensionFor(buffer);
  if (!ext) {
    const e = new Error('That file is not an image we can use (JPG, PNG, WEBP or GIF).');
    e.userFacing = true;
    throw e;
  }
  const emp = await loadEmployee(db, employeeUuid);
  if (!emp) throw new Error('Employee not found');
  if (!String(emp.employee_id || '').trim()) {
    const e = new Error('This person has no Employee ID yet, so there is no folder to keep a photo in.');
    e.userFacing = true;
    throw e;
  }

  const { name: folder, dir } = ensureFolder(emp, emp.document_folder);
  const name = photoNameFor(emp.employee_id, ext);
  const tmp = path.join(dir, `.${name}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, buffer);
  fs.renameSync(tmp, path.join(dir, name));
  removeOtherPhotos(dir, name, emp.employee_id);

  const url = `/uploads/employees/${folder}/${name}?v=${Date.now()}`;
  await db.query(
    `UPDATE employees
        SET photo_url = $1, document_folder = COALESCE(document_folder, $2), updated_at = NOW()
      WHERE id = $3`,
    [url, folder, emp.id]);
  removeLegacyPhoto(emp.photo_url);
  return url;
}

/* ── The uncropped original, for "Adjust position" later ────────────────
 *
 *   <ID>_Profile-Original.<ext>   the picture before cropping
 *   <ID>_Profile-Original.crop    JSON { area:{x,y,width,height}, rotation, photoUrl }
 *                                 (not .json: nodemon would restart on every save)
 *
 * Deliberately NOT the public photo name shape (isPhotoName), so
 * servePublicPhoto never hands it out: only GET /api/profile/photo/original,
 * for its owner, reads it. `photoUrl` ties it to the photo it was cropped
 * into; once the photo changes some other way, the original is stale. */
const ORIG = 'Profile-Original';
const origPrefix = (employeeId) => `${idPart(employeeId)}_${ORIG}.`;

function removeOriginals(dir, employeeId, { keepImage = false } = {}) {
  const prefix = origPrefix(employeeId);
  for (const f of fs.readdirSync(dir)) {
    if (!f.startsWith(prefix)) continue;
    if (keepImage && !f.endsWith('.crop')) continue;
    try { fs.unlinkSync(path.join(dir, f)); } catch { /* already gone */ }
  }
}

/** Only finite, non-negative numbers and quarter turns get stored. */
function cleanCrop(crop) {
  const a = crop && crop.area;
  const n = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v) * 100) / 100 : null);
  const area = a && { x: n(a.x), y: n(a.y), width: n(a.width), height: n(a.height) };
  if (!area || Object.values(area).some(v => v === null) || !area.width || !area.height) return null;
  const rotation = [0, 90, 180, 270].includes(Number(crop.rotation)) ? Number(crop.rotation) : 0;
  return { area, rotation };
}

async function folderOf(db, employeeUuid) {
  const emp = await loadEmployee(db, employeeUuid);
  if (!emp || !emp.document_folder) return null;
  const dir = path.join(EMPLOYEE_ROOT, emp.document_folder);
  return fs.existsSync(dir) ? { emp, dir } : null;
}

/* After a photo save. mode:
 *   'replace'  new original bytes + crop
 *   'keep'     same original, new crop (an Adjust)
 *   'drop'     the photo came from elsewhere, forget any original */
async function saveOriginalPhoto(db, employeeUuid, { mode, buffer, crop, photoUrl }) {
  const f = await folderOf(db, employeeUuid);
  if (!f) return false;
  const { emp, dir } = f;
  const prefix = origPrefix(emp.employee_id);
  const clean = cleanCrop(crop);
  if (mode === 'drop' || !clean) { removeOriginals(dir, emp.employee_id); return false; }
  if (mode === 'replace') {
    const ext = extensionFor(buffer);
    if (!ext || ext === '.gif') { removeOriginals(dir, emp.employee_id); return false; }
    removeOriginals(dir, emp.employee_id);
    const tmp = path.join(dir, `.${prefix}${process.pid}.${Date.now()}.tmp`);
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, path.join(dir, `${prefix}${ext.slice(1)}`));
  } else if (!fs.readdirSync(dir).some(x => x.startsWith(prefix) && !x.endsWith('.crop'))) {
    return false; // 'keep' with nothing kept
  }
  fs.writeFileSync(path.join(dir, `${prefix}crop`), JSON.stringify({ ...clean, photoUrl }));
  return true;
}

/** { file, crop } for the owner, or null when none / stale. */
async function loadOriginalPhoto(db, employeeUuid) {
  const f = await folderOf(db, employeeUuid);
  if (!f) return null;
  const { emp, dir } = f;
  const prefix = origPrefix(emp.employee_id);
  const image = fs.readdirSync(dir).find(x => x.startsWith(prefix) && /\.(jpg|png|webp)$/.test(x));
  if (!image) return null;
  let meta;
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, `${prefix}crop`), 'utf8')); } catch { return null; }
  if (!meta || meta.photoUrl !== emp.photo_url) return null;
  return { file: path.join(dir, image), crop: cleanCrop(meta) };
}

async function deleteProfilePhoto(db, employeeUuid) {
  const emp = await loadEmployee(db, employeeUuid);
  if (!emp) return;
  if (emp.document_folder) {
    const dir = path.join(EMPLOYEE_ROOT, emp.document_folder);
    if (fs.existsSync(dir)) { removeOtherPhotos(dir, null, emp.employee_id); removeOriginals(dir, emp.employee_id); }
  }
  removeLegacyPhoto(emp.photo_url);
  await db.query('UPDATE employees SET photo_url = NULL, updated_at = NOW() WHERE id = $1', [emp.id]);
}

/* GET /uploads/employees/<folder>/<ID>_Profile-Photo.<ext>, without a token.
 *
 * This is the ONLY file this mount ever serves. Anything that is not exactly
 * that shape answers 404 here and now — it used to call next() and fall
 * through to the generic, token-only /uploads handler below, which checks
 * that a caller is signed in but never that they own the file being asked
 * for. That let any authenticated employee read a colleague's documents by
 * guessing the predictable folder/file name (see documentStore.js's naming
 * scheme). Employee documents have exactly one authorized door now:
 * GET /api/documents/:employeeId/:docId/file, which checks ownership.
 *
 * The file's id must also match the folder's id, so one person's folder
 * cannot be used to serve a photo named for somebody else. */
function servePublicPhoto(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(404).end();
  let parts;
  try { parts = decodeURIComponent(req.path).split('/').filter(Boolean); } catch { return res.status(404).end(); }
  if (parts.length !== 2) return res.status(404).end();
  const [folder, file] = parts;
  if (!isPhotoName(file) || folder.startsWith('.')) return res.status(404).end();
  const id = file.slice(0, file.indexOf('_'));
  if (folder !== id && !folder.startsWith(`${id}_`)) return res.status(404).end();

  res.sendFile(`${folder}/${file}`, {
    root: EMPLOYEE_ROOT,
    dotfiles: 'deny',
    headers: { 'Cache-Control': 'public, max-age=86400' },
  }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
}

module.exports = {
  photoNameFor, isPhotoName, extensionFor,
  saveProfilePhoto, deleteProfilePhoto, servePublicPhoto,
  saveOriginalPhoto, loadOriginalPhoto,
};
