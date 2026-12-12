import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve as resolvePath } from 'node:path';
import { familyOf, KINDS, seg, type Kind } from '#lib/classify.ts';
import { quantOf } from '#lib/quant.ts';
import { readCard } from './cards';
import { aria2 } from './aria2';
import { getDb, getFiles, getModel, getSettings, MODELS_DIR, type File, type Model } from './db';
import { authOptions, resolve, type Resolved } from './sources';
import { samePieces } from './torrent';

const ROOT = resolvePath(MODELS_DIR);
export const modelPath = (m: Pick<Model, 'dir'>) => join(ROOT, m.dir);

/** Live download speed per model id, bytes/s. Kept in memory only. */
export const speeds = new Map<number, number>();

type NewModel = Omit<Resolved, 'files' | 'images'> & { dir?: string };

function insertModel(r: NewModel, status: Model['status'], gid: string | null = null) {
	const dir = r.dir ?? `${r.kind}/${r.family}/${r.variant}`;
	// Same repo again (maybe moved to another family since): reuse it
	const existing = getDb()
		.query("SELECT id, dir FROM models WHERE dir = ? OR (source = ? AND ref = ? AND source IN ('hf', 'modelscope', 'civitai', 'url'))")
		.get(dir, r.source, r.ref) as { id: number; dir: string } | null;
	if (existing) return { id: existing.id, dir: existing.dir, existed: true };
	const { id } = getDb()
		.query(
			`INSERT INTO models (source, ref, title, revision, dir, kind, family, task, description, description_type, meta, tags, nsfw, status, gid)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
		)
		.get(r.source, r.ref, r.title, r.revision, dir, r.kind, r.family, r.task, r.description, r.description_type, JSON.stringify(r.meta), [...new Set(r.tags)].join(' '), r.nsfw ? 1 : 0, status, gid) as { id: number };
	return { id, dir, existed: false };
}

function insertFiles(modelId: number, files: { name: string; size: number; sha256?: string | null; url?: string | null; idx?: number | null; quant?: string }[]) {
	const groups = new Set(files.map((f) => f.quant ?? quantOf(f.name)));
	const q = getDb().query('INSERT INTO files (model_id, name, size, sha256, url, idx, quant, selected) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
	for (const f of files) q.run(modelId, f.name, f.size, f.sha256 ?? null, f.url ?? null, f.idx ?? null, f.quant ?? quantOf(f.name), groups.size === 1 ? 1 : 0);
}

async function savePreviews(modelId: number, dir: string, images: Resolved['images']) {
	const saved: { file: string; nsfw: boolean }[] = [];
	for (const [i, img] of images.entries()) {
		const res = await fetch(img.url.replace('/original=true/', '/width=512/')).catch(() => null);
		if (!res?.ok) continue;
		const file = `.previews/${i}.${res.headers.get('content-type')?.split('/')[1]?.replace('jpeg', 'jpg') ?? 'jpg'}`;
		await Bun.write(join(dir, file), res);
		saved.push({ file, nsfw: img.nsfw });
	}
	const m = getModel(modelId)!;
	getDb().query('UPDATE models SET meta = ? WHERE id = ?').run(JSON.stringify({ ...JSON.parse(m.meta), images: saved }), modelId);
}

/** The same repo already added from the other site (HF <-> ModelScope), matched by owner/name. */
function sameRepo(r: Resolved): Model | null {
	if (r.source !== 'hf' && r.source !== 'modelscope') return null;
	const id = r.ref.replace(/^[^:/]*:/, '').toLowerCase(); // modelscope refs start with "host:"
	return getDb()
		.query("SELECT * FROM models WHERE source != ? AND ((source = 'hf' AND lower(ref) = ?) OR (source = 'modelscope' AND lower(ref) LIKE '%:' || ?))")
		.get(r.source, id, id) as Model | null;
}

/** A file can come from both sites only when it is surely the same: same name and size, and same sha256 if either site gives one. */
export const sameFile = (a: { name: string; size: number; sha256: string | null }, b: { name: string; size: number; sha256: string | null }) =>
	a.name === b.name && a.size > 0 && a.size === b.size && a.sha256?.toLowerCase() === b.sha256?.toLowerCase();

/** A torrent gives no sha256: a big file with the same name and size is the surest match it allows. */
export const sameBigFile = (a: { name: string; size: number }, b: { name: string; size: number }) =>
	a.size >= 10 * 2 ** 20 && a.size === b.size && basename(a.name) === basename(b.name);

/** A model (torrent or not, as `torrent` says) that has a big file of the list. */
function sameContent(files: { name: string; size: number }[], torrent: boolean): Model | null {
	const q = getDb().query(`SELECT f.name AS file, m.* FROM files f JOIN models m ON m.id = f.model_id WHERE m.source ${torrent ? '=' : '!='} 'torrent' AND f.size = ?`);
	for (const f of files) {
		const hit = (q.all(f.size) as (Model & { file: string })[]).find((r) => sameBigFile(f, { name: r.file, size: f.size }));
		if (hit) return hit;
	}
	return null;
}

/** Torrent files that are a model file (sameBigFile): aria2 index, path inside the torrent dir, model file name. */
export const seedPlan = (torrent: { name: string; size: number; idx: number }[], files: { name: string; size: number }[]) =>
	torrent.flatMap((t) => {
		const f = files.find((f) => sameBigFile(t, f));
		return f ? [{ idx: t.idx, path: t.name, file: f.name }] : [];
	});
type SeedPlan = ReturnType<typeof seedPlan>;

/** Adds a link to the model's sources (shown on the card and the page). */
function linkMirror(m: Model, x: { source: string; url: string; auth: boolean; from?: number; seed?: SeedPlan }) {
	const meta = JSON.parse(m.meta);
	if (!(meta.mirrors ?? []).some((y: { url: string }) => y.url === x.url)) meta.mirrors = [...(meta.mirrors ?? []), x];
	getDb().query('UPDATE models SET meta = ? WHERE id = ?').run(JSON.stringify(meta), m.id);
}

/** Second site of a known repo: its URLs become mirrors of the matching files, so aria2 downloads from both. */
function addMirror(m: Model, r: Resolved): number {
	linkMirror(m, { source: r.source, url: r.meta.url as string, auth: Boolean(r.meta.auth) });
	const db = getDb();
	const set = db.query('UPDATE files SET mirrors = ? WHERE id = ?');
	for (const f of getFiles(m.id)) {
		const other = r.files.find((o) => sameFile(f, o));
		const list = new Set(f.mirrors?.split('\n').filter(Boolean));
		if (other && !list.has(other.url)) set.run([...list, other.url].join('\n'), f.id);
	}
	return m.id;
}

export async function addLink(link: string): Promise<number> {
	if (link.startsWith('magnet:')) {
		const dn = new URLSearchParams(link.slice(link.indexOf('?'))).get('dn');
		return addTorrent(dn ?? 'magnet', (dir) => aria2('addUri', [link], { dir }));
	}
	const r = await resolve(link);
	const same = sameRepo(r) ?? sameContent(r.files, true);
	if (same) return addMirror(same, r);
	const { id, dir, existed } = insertModel(r, 'picking');
	if (existed) return id;
	insertFiles(id, r.files);
	mkdirSync(modelPath({ dir }), { recursive: true });
	await savePreviews(id, modelPath({ dir }), r.images);
	return id;
}

/** Uploaded file: a .torrent, or a character card / lorebook (stored as is, ready at once). */
export async function addUpload(name: string, base64: string) {
	if (name.endsWith('.torrent')) return addTorrentFile(name, base64);
	const bytes = Buffer.from(base64, 'base64');
	const c = readCard(name, bytes);
	const file = seg(name);
	const { id, dir, existed } = insertModel(
		{
			source: 'upload',
			ref: name,
			title: c.title,
			revision: null,
			kind: c.kind,
			family: c.creator ? seg(c.creator.toLowerCase()) : 'misc',
			task: null,
			variant: seg(c.title),
			description: c.description,
			description_type: 'markdown',
			meta: { creator: c.creator ? { name: c.creator } : null, ...(file.endsWith('.png') && { images: [{ file, nsfw: c.tags.some((t) => /nsfw/i.test(t)) }] }) },
			tags: c.tags.map((t) => t.toLowerCase().trim().replace(/\s+/g, '_')),
			nsfw: c.tags.some((t) => /nsfw/i.test(t))
		},
		'ready'
	);
	if (existed) return id;
	mkdirSync(modelPath({ dir }), { recursive: true });
	writeFileSync(join(modelPath({ dir }), file), bytes);
	insertFiles(id, [{ name: file, size: bytes.length }]);
	getDb().query("UPDATE files SET selected = 1, status = 'done', done_bytes = size WHERE model_id = ?").run(id);
	return id;
}

function addTorrentFile(name: string, base64: string) {
	return addTorrent(name.replace(/\.torrent$/, ''), (dir) => {
		writeFileSync(join(dir, 'source.torrent'), Buffer.from(base64, 'base64')); // kept so a lost download can be added again
		return aria2('addTorrent', base64, [], { dir, pause: 'true' });
	});
}

async function addTorrent(title: string, add: (dir: string) => Promise<string>) {
	const dir = `torrents/t${Date.now()}`; // until metadata gives the name; then moved to model/<family>/<name>
	mkdirSync(join(ROOT, dir), { recursive: true }); // aria2 saves magnet metadata here only if the folder exists
	const gid = await add(join(ROOT, dir));
	const { id } = insertModel(
		{ source: 'torrent', ref: title, title, revision: null, dir, kind: 'model', family: 'misc', task: null, variant: '', description: null, description_type: null, meta: {}, tags: ['torrent'], nsfw: false },
		'metadata',
		gid
	);
	return id;
}

/** After metadata is known: the torrent waits paused (pause-metadata) so the user can pick files. */
async function loadTorrentFiles(m: Model, gid: string) {
	const s = await aria2('tellStatus', gid, ['files', 'bittorrent', 'infoHash']);
	const dir = modelPath(m);
	const files = s.files.map((f: any) => ({ name: relative(dir, f.path), size: Number(f.length), idx: Number(f.index) }));
	const title = s.bittorrent?.info?.name ?? m.title;
	const same = sameContent(files, false);
	if (same) {
		// Nothing is downloaded yet (paused): the torrent becomes a source of the known model, its own entry goes.
		// Its .torrent moves to <model>/.seed/: sync() seeds it from the model's files once they are downloaded.
		// shortcut: one seeding torrent per model (the first with a saved .torrent); later ones are only links
		const seedDir = join(modelPath(same), '.seed');
		const t = readdirSync(dir).find((n) => n.endsWith('.torrent'));
		const plan = t && !existsSync(seedDir) ? seedPlan(files, getFiles(same.id)) : undefined;
		if (plan) {
			mkdirSync(seedDir, { recursive: true });
			renameSync(join(dir, t!), join(seedDir, 'source.torrent'));
		}
		linkMirror(same, { source: 'torrent', url: `magnet:?xt=urn:btih:${s.infoHash}&dn=${encodeURIComponent(title)}`, auth: false, from: m.id, seed: plan });
		getDb().query('UPDATE models SET gid = ? WHERE id = ?').run(gid, m.id);
		return remove(m.id);
	}
	insertFiles(m.id, files);
	getDb().query("UPDATE models SET gid = ?, title = ?, status = 'picking' WHERE id = ?").run(gid, title, m.id);
	await classify(m.id, { kind: 'model', family: familyOf(title), task: null }, seg(title));
}

/**
 * Sets kind/family/task and moves the folder to <kind>/<family>/<variant>.
 * Only before the download starts or after it ends: aria2 keeps writing to the old path otherwise.
 */
export async function classify(id: number, c: { kind: string; family: string; task: string | null }, variant?: string) {
	const m = getModel(id);
	if (!m) throw new Error('Model not found');
	const kind = (KINDS as readonly string[]).includes(c.kind) ? (c.kind as Kind) : 'other';
	const family = seg(c.family.trim().toLowerCase() || 'misc');
	const dir = `${kind}/${family}/${variant ?? basename(m.dir)}`;
	if (dir !== m.dir) {
		if (m.status !== 'picking' && m.status !== 'ready') throw new Error('Wait until the download ends, then move it.');
		if (getDb().query('SELECT 1 FROM models WHERE dir = ?').get(dir)) throw new Error(`${dir} is already used by another model`);
		const from = modelPath(m);
		const to = modelPath({ dir });
		if (existsSync(to)) throw new Error(`${dir} already exists on disk`);
		// aria2 keeps a torrent's file paths once metadata is known (changeOption dir has no effect):
		// take it out, move, then add it again from the saved .torrent while picking. A seeding torrent stops.
		if (m.gid) { // a non-torrent model's gid is its seeding torrent mirror: sync() seeds it again from the new folder
			await aria2('forceRemove', m.gid).catch(() => {});
			await aria2('removeDownloadResult', m.gid).catch(() => {});
			getDb().query('UPDATE models SET gid = NULL WHERE id = ?').run(id);
		}
		mkdirSync(dirname(to), { recursive: true });
		if (existsSync(from)) renameSync(from, to);
		pruneEmpty(dirname(from));
	}
	getDb().query('UPDATE models SET kind = ?, family = ?, task = ?, dir = ? WHERE id = ?').run(kind, family, c.task?.trim() || null, dir, id);
	if (dir !== m.dir && m.source === 'torrent' && m.gid && m.status === 'picking') await readdTorrent(getModel(id)!, true);
}

/** Removes empty parent folders up to the models root (left after a move or delete). */
function pruneEmpty(dir: string) {
	for (let d = dir; d.startsWith(ROOT + '/'); d = dirname(d)) {
		try {
			rmdirSync(d);
		} catch {
			return; // not empty
		}
	}
}

export function freeBytes() {
	mkdirSync(ROOT, { recursive: true });
	const s = statfsSync(ROOT);
	return s.bavail * s.bsize;
}

async function addFile(m: Model, f: File) {
	const { uri, header } = authOptions(m, f.url!);
	// mirrors only without a token header: aria2 would send it to every site
	const mirrors = header || JSON.parse(m.meta).mirrors?.some((x: { auth: boolean }) => x.auth) ? [] : (f.mirrors?.split('\n').filter(Boolean) ?? []);
	const gid = await aria2('addUri', [uri, ...mirrors], {
		dir: modelPath(m),
		out: f.name,
		...(f.sha256 && { checksum: `sha-256=${f.sha256}` }),
		...(header && { header })
	});
	getDb().query("UPDATE files SET gid = ?, status = 'downloading' WHERE id = ?").run(gid, f.id);
}

export async function start(id: number, fileIds: number[]) {
	const m = getModel(id);
	if (!m) throw new Error('Model not found');
	const db = getDb();
	db.query('UPDATE files SET selected = 0 WHERE model_id = ?').run(id);
	const mark = db.query('UPDATE files SET selected = 1 WHERE id = ? AND model_id = ?');
	for (const fid of fileIds) mark.run(fid, id);
	const todo = getFiles(id).filter((f) => f.selected && f.status !== 'done');
	if (!todo.length) throw new Error('Pick at least one file');

	const need = todo.reduce((s, f) => s + f.size - f.done_bytes, 0);
	const free = freeBytes();
	if (need > free) throw new Error(`Not enough disk space: need ${gb(need)}, free ${gb(free)}`);

	if (m.source === 'torrent') {
		await aria2('changeOption', m.gid, { 'select-file': todo.map((f) => f.idx).join(',') });
		await aria2('unpause', m.gid).catch(() => {}); // already running is fine
		for (const f of todo) db.query("UPDATE files SET gid = ?, status = 'downloading' WHERE id = ?").run(m.gid, f.id);
	} else {
		for (const f of todo) await addFile(m, f);
	}
	db.query("UPDATE models SET status = 'downloading', error = NULL WHERE id = ?").run(id);
}

export async function pause(id: number) {
	const files = getFiles(id).filter((f) => f.status === 'downloading');
	for (const gid of new Set(files.map((f) => f.gid))) await aria2('pause', gid).catch(() => {});
	getDb().query("UPDATE files SET status = 'paused' WHERE model_id = ? AND status = 'downloading'").run(id);
	getDb().query("UPDATE models SET status = 'paused' WHERE id = ?").run(id);
	speeds.delete(id);
}

/** Resume paused files; files that aria2 lost (error, restart without session) are added again and continue from the partial file. */
export async function resume(id: number) {
	const m = getModel(id)!;
	const todo = getFiles(id).filter((f) => f.selected && f.status !== 'done');
	for (const gid of new Set(todo.map((f) => f.gid))) {
		const ok = gid && (await aria2('unpause', gid).then(() => true, () => false));
		const rows = todo.filter((f) => f.gid === gid);
		if (ok) for (const f of rows) getDb().query("UPDATE files SET status = 'downloading' WHERE id = ?").run(f.id);
		else if (m.source === 'torrent') await readdTorrent(m);
		else for (const f of rows) await addFile(m, f);
	}
	getDb().query("UPDATE models SET status = 'downloading', error = NULL WHERE id = ?").run(id);
}

/** Adds the torrent again from the saved .torrent (uploaded, or saved by aria2 for magnets): after aria2 lost it, or after a move. */
async function readdTorrent(m: Model, paused = false) {
	const dir = modelPath(m);
	const t = readdirSync(dir).find((n) => n.endsWith('.torrent'));
	if (!t) throw new Error('No saved .torrent file. Delete this model and add the magnet again.');
	const selected = getFiles(m.id).filter((f) => f.selected);
	const opts = paused ? { dir, pause: 'true' } : { dir, 'select-file': selected.map((f) => f.idx).join(',') };
	const gid = await aria2('addTorrent', readFileSync(join(dir, t)).toString('base64'), [], opts);
	getDb().query('UPDATE models SET gid = ? WHERE id = ?').run(gid, m.id);
	if (paused) return;
	for (const f of selected) getDb().query("UPDATE files SET gid = ?, status = CASE status WHEN 'done' THEN 'done' ELSE 'downloading' END WHERE id = ?").run(gid, f.id);
}

/**
 * Seeds the model's torrent mirror from its downloaded files: hard links in .seed/ give aria2 the torrent's layout
 * (no copy), check-integrity verifies them, select-file keeps the other torrent files out. Ratio: the global seed-ratio.
 * Files match by name and size; sample piece hashes must match too, else aria2 would write the torrent's data
 * into a different file through the hard link. Hard links need a filesystem (NAS share) that has them, else the model shows the error.
 */
async function seed(m: Model) {
	const dir = join(modelPath(m), '.seed');
	const plan = (JSON.parse(m.meta).mirrors as { seed?: SeedPlan }[]).find((x) => x.seed)!.seed!;
	const torrentFile = readFileSync(join(dir, 'source.torrent'));
	const done = new Set(getFiles(m.id).filter((f) => f.status === 'done').map((f) => f.name));
	const ready = plan.filter((p) => done.has(p.file));
	if (!ready.length) return; // none of its files downloaded (yet)
	const use = ready.filter((p) => samePieces(torrentFile, p.idx, join(modelPath(m), p.file)));
	if (!use.length) return stopSeed(m, 'the torrent files differ from the downloaded ones');
	for (const p of use) {
		const to = join(dir, p.path);
		mkdirSync(dirname(to), { recursive: true });
		if (!existsSync(to)) linkSync(join(modelPath(m), p.file), to);
	}
	const gid = await aria2('addTorrent', torrentFile.toString('base64'), [], { dir, 'select-file': use.map((p) => p.idx).join(','), 'check-integrity': 'true' });
	getDb().query('UPDATE models SET gid = ?, error = NULL WHERE id = ?').run(gid, m.id);
}

/** Seeding ended (ratio reached) or failed: the seed folder (hard links and .torrent) goes, model files stay. */
async function stopSeed(m: Model, error: string | null) {
	await aria2('removeDownloadResult', m.gid).catch(() => {});
	rmSync(join(modelPath(m), '.seed'), { recursive: true, force: true });
	getDb().query('UPDATE models SET gid = NULL, error = ? WHERE id = ?').run(error && `Seeding stopped: ${error}`, m.id);
}

export async function remove(id: number) {
	const m = getModel(id);
	if (!m) return;
	const gids = new Set([m.gid, ...getFiles(id).map((f) => f.gid)].filter(Boolean));
	for (const gid of gids) {
		await aria2('forceRemove', gid).catch(() => {});
		await aria2('removeDownloadResult', gid).catch(() => {});
	}
	const dir = modelPath(m);
	if (relative(ROOT, dir).split('/').length < 2) throw new Error(`Refusing to delete ${dir}`);
	rmSync(dir, { recursive: true, force: true });
	pruneEmpty(dirname(dir));
	getDb().query('DELETE FROM models WHERE id = ?').run(id);
	speeds.delete(id);
}

const STATUS: Record<string, File['status']> = { active: 'downloading', waiting: 'downloading', paused: 'paused', complete: 'done', error: 'error', removed: 'error' };

/** Called every few seconds: copies aria2 progress into the db. */
export async function sync() {
	const db = getDb();
	for (const m of db.query("SELECT * FROM models WHERE status = 'metadata'").all() as Model[]) {
		const s = await aria2('tellStatus', m.gid, ['status', 'followedBy', 'errorMessage']).catch((e) => ({ status: 'error', errorMessage: e.message }));
		if (s.followedBy?.length) await loadTorrentFiles(m, s.followedBy[0]);
		else if (s.status === 'paused') await loadTorrentFiles(m, m.gid!); // .torrent file: metadata known at once
		else if (s.status === 'error') db.query("UPDATE models SET status = 'error', error = ? WHERE id = ?").run(s.errorMessage, m.id);
	}

	const active = db.query("SELECT f.*, m.source FROM files f JOIN models m ON m.id = f.model_id WHERE f.status = 'downloading'").all() as (File & { source: string })[];
	const touched = new Set<number>();
	speeds.clear();
	for (const gid of new Set(active.map((f) => f.gid))) {
		const rows = active.filter((f) => f.gid === gid);
		const modelId = rows[0].model_id;
		touched.add(modelId);
		let s: any;
		try {
			s = await aria2('tellStatus', gid, ['status', 'completedLength', 'downloadSpeed', 'errorMessage', 'seeder', 'files']);
		} catch (e) {
			s = { status: 'error', errorMessage: 'aria2 lost this download. Press resume.' };
		}
		const status = s.seeder === 'true' ? 'done' : (STATUS[s.status] ?? 'downloading');
		speeds.set(modelId, (speeds.get(modelId) ?? 0) + Number(s.downloadSpeed ?? 0));
		for (const f of rows) {
			const done = f.idx ? s.files?.[f.idx - 1]?.completedLength : s.completedLength;
			db.query('UPDATE files SET status = ?, done_bytes = ? WHERE id = ?').run(status, Number(done ?? f.done_bytes), f.id);
		}
		if (status === 'error') db.query('UPDATE models SET error = ? WHERE id = ?').run(s.errorMessage || 'aria2 stopped this download. Press resume.', modelId);
	}

	for (const id of touched) {
		const sel = getFiles(id).filter((f) => f.selected);
		const status = sel.some((f) => f.status === 'error')
			? 'error'
			: sel.every((f) => f.status === 'done')
				? 'ready'
				: sel.some((f) => f.status === 'downloading')
					? 'downloading'
					: 'paused';
		db.query('UPDATE models SET status = ? WHERE id = ?').run(status, id);
	}

	// Downloaded models with a torrent mirror: seed it (again after aria2 lost it) until the ratio is reached
	const seeds = db.query("SELECT * FROM models WHERE source != 'torrent' AND status = 'ready' AND EXISTS (SELECT 1 FROM json_each(meta, '$.mirrors') WHERE value ->> 'seed' IS NOT NULL)").all() as Model[];
	for (const m of seeds) {
		if (!existsSync(join(modelPath(m), '.seed'))) continue; // seeded already
		const s = m.gid && (await aria2('tellStatus', m.gid, ['status', 'errorMessage']).catch(() => null));
		if (!s) await seed(m).catch((e) => db.query('UPDATE models SET error = ? WHERE id = ?').run(`Seeding: ${e.message}`, m.id));
		else if (s.status === 'complete' || s.status === 'error' || s.status === 'removed') await stopSeed(m, s.errorMessage || null);
	}
}

export async function applySettings() {
	const s = getSettings();
	await aria2('changeGlobalOption', {
		'max-overall-download-limit': String(Math.round(s.speedLimitMbit * 125_000)), // Mbit/s -> bytes/s, 0 = no limit
		'max-concurrent-downloads': String(s.maxConcurrent),
		'seed-ratio': String(s.seedRatio)
	});
}

/** Adds folders <kind>/<family>/<variant> under the models dir that the db doesn't know yet. */
export function scan() {
	const known = new Set((getDb().query('SELECT dir FROM models').all() as { dir: string }[]).map((r) => r.dir));
	const subdirs = (d: string) =>
		existsSync(join(ROOT, d)) ? readdirSync(join(ROOT, d), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name) : [];
	let added = 0;
	for (const kind of KINDS)
		for (const family of subdirs(kind))
			for (const variant of subdirs(`${kind}/${family}`)) {
				const dir = `${kind}/${family}/${variant}`;
				if (known.has(dir)) continue;
				const files = (readdirSync(join(ROOT, dir), { recursive: true }) as string[])
					.filter((n) => !n.startsWith('.previews') && !n.endsWith('.aria2') && statSync(join(ROOT, dir, n)).isFile())
					.map((name) => ({ name, size: statSync(join(ROOT, dir, name)).size }));
				if (!files.length) continue;
				const { id } = insertModel(
					{ source: 'local', ref: dir, title: variant, revision: null, dir, kind, family, task: null, variant, description: null, description_type: null, meta: {}, tags: ['local'], nsfw: false },
					'ready'
				);
				insertFiles(id, files);
				getDb().query("UPDATE files SET selected = 1, status = 'done', done_bytes = size WHERE model_id = ?").run(id);
				added++;
			}
	return added;
}

export const gb = (n: number) => `${(n / 1e9).toFixed(2)} GB`;
