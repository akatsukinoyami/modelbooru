import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve as resolvePath } from 'node:path';
import { familyOf, KINDS, seg, seriesOf, type Kind } from '#lib/classify.ts';
import type { Seed } from '#lib/api.ts';
import { quantOf } from '#lib/quant.ts';
import { readCard } from './cards';
import { aria2 } from './aria2';
import { getDb, getFiles, getModel, getSettings, MODELS_DIR, type File, type Model } from './db';
import { authOptions, resolve, type Resolved } from './sources';
import { parseTorrent, samePieces } from './torrent';

const ROOT = resolvePath(MODELS_DIR);
export const modelPath = (m: Pick<Model, 'dir'>) => join(ROOT, m.dir);

/** Live download speed per model id, bytes/s. Kept in memory only. */
export const speeds = new Map<number, number>();
export const seeding = new Map<number, Seed>();

type NewModel = Omit<Resolved, 'files' | 'images'> & { dir?: string; series?: string };

function insertModel(r: NewModel, status: Model['status'], gid: string | null = null) {
	const series = r.series ?? seriesOf(r.family, r.meta.base_model);
	const dir = r.dir ?? `${r.kind}/${series}/${r.family}/${r.variant}`;
	// Same repo again (maybe moved to another family since): reuse it
	const existing = getDb()
		.query("SELECT id, dir FROM models WHERE dir = ? OR (source = ? AND ref = ? AND source IN ('hf', 'modelscope', 'civitai', 'url'))")
		.get(dir, r.source, r.ref) as { id: number; dir: string } | null;
	if (existing) return { id: existing.id, dir: existing.dir, existed: true };
	const { id } = getDb()
		.query(
			`INSERT INTO models (source, ref, title, revision, dir, kind, family, series, task, description, description_type, meta, tags, nsfw, status, gid)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
		)
		.get(r.source, r.ref, r.title, r.revision, dir, r.kind, r.family, series, r.task, r.description, r.description_type, JSON.stringify(r.meta), [...new Set(r.tags)].join(' '), r.nsfw ? 1 : 0, status, gid) as { id: number };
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

/** Adds a link to the model's sources (shown on the card and the page). */
function linkMirror(m: Model, x: { source: string; url: string; auth: boolean; from?: number }) {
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
		if (m.source === 'torrent') {
			// a torrent model's files get the site's URL: web seeds for the torrent
			const o = r.files.find((o) => sameBigFile(f, o));
			if (o && !f.url) db.query('UPDATE files SET url = ? WHERE id = ?').run(o.url, f.id);
			continue;
		}
		const other = r.files.find((o) => sameFile(f, o));
		const list = new Set(f.mirrors?.split('\n').filter(Boolean));
		if (other && !list.has(other.url)) set.run([...list, other.url].join('\n'), f.id);
	}
	return m.id;
}

export async function addLink(link: string): Promise<number> {
	if (link.startsWith('magnet:')) {
		const dn = new URLSearchParams(link.slice(link.indexOf('?'))).get('dn');
		const id = torrentModel(dn ?? 'magnet');
		const gid = await aria2('addUri', [link], { dir: modelPath(getModel(id)!) }).catch((e) => (remove(id), Promise.reject(e)));
		getDb().query('UPDATE models SET gid = ? WHERE id = ?').run(gid, id);
		return id;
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

const TORRENT = '.source.torrent';
/** The model's saved .torrent: ours, or one from before (source.torrent, <infohash>.torrent). */
export function torrentPath(m: Pick<Model, 'dir'>) {
	const dir = modelPath(m);
	if (existsSync(join(dir, TORRENT))) return join(dir, TORRENT);
	const t = existsSync(dir) ? readdirSync(dir).find((n) => n.endsWith('.torrent')) : undefined;
	return t ? join(dir, t) : null;
}

const magnetOf = (t: { infoHash: string; name: string }) => `magnet:?xt=urn:btih:${t.infoHash}&dn=${encodeURIComponent(t.name)}`;

/** A torrent waits in torrents/t<time>/ until its file list is known; then it gets its own folder like any model. */
function torrentModel(title: string) {
	const dir = `torrents/t${Date.now()}`;
	mkdirSync(join(ROOT, dir), { recursive: true }); // aria2 saves magnet metadata here only if the folder exists
	return insertModel(
		{ source: 'torrent', ref: title, title, revision: null, dir, kind: 'model', family: 'misc', task: null, variant: '', description: null, description_type: null, meta: {}, tags: ['torrent'], nsfw: false },
		'metadata'
	).id;
}

async function addTorrentFile(name: string, base64: string) {
	const buf = Buffer.from(base64, 'base64');
	parseTorrent(buf); // a bad file fails here, before anything is made
	const id = torrentModel(name.replace(/\.torrent$/, ''));
	await fromTorrent(getModel(id)!, buf);
	return id;
}

/** Magnet: aria2 gets only the metadata (pause-metadata keeps the real download paused), we add it again ourselves. */
async function loadMagnet(m: Model, gid: string) {
	const { infoHash } = await aria2('tellStatus', gid, ['infoHash']);
	const file = join(modelPath(m), `${infoHash}.torrent`); // bt-save-metadata
	if (!existsSync(file)) return; // not written yet: next sync
	const buf = readFileSync(file);
	for (const g of [gid, m.gid]) {
		await aria2('forceRemove', g).catch(() => {});
		await aria2('removeDownloadResult', g).catch(() => {});
	}
	rmSync(file);
	getDb().query('UPDATE models SET gid = NULL WHERE id = ?').run(m.id);
	await fromTorrent(getModel(m.id)!, buf);
}

/** File list known: the torrent is a source of a known model, or a model of its own, picked like any other. */
async function fromTorrent(m: Model, buf: Buffer) {
	const t = parseTorrent(buf);
	const same = sameContent(t.files.map((f) => ({ name: f.path, size: f.size })), false);
	if (same) {
		await attachTorrent(same, buf, t, m.id);
		return remove(m.id);
	}
	insertFiles(m.id, t.files.map((f) => ({ name: f.inner, size: f.size, idx: f.idx })));
	writeFileSync(join(modelPath(m), TORRENT), buf);
	getDb().query("UPDATE models SET title = ?, meta = ?, status = 'picking' WHERE id = ?").run(t.name, JSON.stringify({ url: magnetOf(t) }), m.id);
	await classify(m.id, { kind: 'model', family: familyOf(t.name), task: null }, seg(t.name));
}

/** The torrent's big files that are this model's files get its index: they download from peers and web seeds, then seed. */
async function attachTorrent(m: Model, buf: Buffer, t: ReturnType<typeof parseTorrent>, from: number) {
	linkMirror(m, { source: 'torrent', url: magnetOf(t), auth: false, from });
	if (torrentPath(m)) return; // shortcut: one torrent per model; later ones are only links
	const set = getDb().query('UPDATE files SET idx = ? WHERE id = ?');
	let any = false;
	for (const f of getFiles(m.id)) {
		const o = t.files.find((o) => sameBigFile(f, { name: o.path, size: o.size }));
		if (o) (set.run(o.idx, f.id), (any = true));
	}
	if (!any) return;
	mkdirSync(modelPath(m), { recursive: true });
	writeFileSync(join(modelPath(m), TORRENT), buf);
	// downloaded already: seed them. Files still on HTTP stay there (shortcut: they do not seed after).
	const done = getFiles(m.id).filter((f) => f.idx && f.status === 'done');
	if (done.length) await startTorrent(getModel(m.id)!, done);
}

/** HTTP sources of the torrent's files, through /ws/<id>/ (aria2 adds the torrent's own paths to it). */
function webSeeds(m: Model, files: File[]) {
	const base = process.env.WEBSEED_URL;
	const auth = JSON.parse(m.meta).auth || JSON.parse(m.meta).mirrors?.some((x: { auth: boolean }) => x.auth);
	// shortcut: no web seeds for gated models: aria2 would need the token for every host
	return base && !auth && files.some((f) => f.url) ? [`${base.replace(/\/$/, '')}/ws/${m.id}/`] : [];
}

/**
 * Downloads and seeds the files in the model folder: index-out puts each torrent file at the model's own path.
 * A downloaded file joins only if sample pieces match the torrent, else aria2 would write the torrent's data into it.
 */
async function startTorrent(m: Model, files: File[]) {
	const tp = torrentPath(m);
	if (!tp) throw new Error('No saved .torrent file. Delete this model and add the magnet again.');
	const buf = readFileSync(tp);
	const db = getDb();
	const use = files.filter((f) => f.status !== 'done' || samePieces(buf, f.idx!, join(modelPath(m), f.name)));
	for (const f of files) if (!use.includes(f)) db.query('UPDATE files SET idx = NULL WHERE id = ?').run(f.id); // stays as downloaded
	if (m.gid) {
		// aria2 refuses the same torrent twice
		await aria2('forceRemove', m.gid).catch(() => {});
		await aria2('removeDownloadResult', m.gid).catch(() => {});
	}
	if (!use.length) return db.query('UPDATE models SET gid = NULL WHERE id = ?').run(m.id);
	const gid = await aria2('addTorrent', buf.toString('base64'), webSeeds(m, use), {
		dir: modelPath(m),
		'select-file': use.map((f) => f.idx).join(','),
		'index-out': use.map((f) => `${f.idx}=${f.name}`),
		'check-integrity': 'true'
	});
	db.query('UPDATE models SET gid = ? WHERE id = ?').run(gid, m.id);
	for (const f of use) db.query("UPDATE files SET gid = ?, status = CASE status WHEN 'done' THEN 'done' ELSE 'downloading' END WHERE id = ?").run(gid, f.id);
}

/**
 * Sets kind/family/series/task and moves the folder to <kind>/<series>/<family>/<variant>.
 * aria2 keeps the old path: a running download or seed stops, moves with its partial files, and starts again.
 */
export async function classify(id: number, c: { kind: string; family: string; series?: string; task: string | null }, variant?: string) {
	const m = getModel(id);
	if (!m) throw new Error('Model not found');
	const kind = (KINDS as readonly string[]).includes(c.kind) ? (c.kind as Kind) : 'other';
	const family = seg(c.family.trim().toLowerCase() || 'misc');
	// empty series: guess it again from the family
	const series = c.series?.trim() ? seg(c.series.trim().toLowerCase()) : seriesOf(family, JSON.parse(m.meta).base_model);
	const dir = `${kind}/${series}/${family}/${variant ?? basename(m.dir)}`;
	if (dir !== m.dir) {
		if (m.status === 'metadata') throw new Error('Wait for the file list, then move it.');
		if (getDb().query('SELECT 1 FROM models WHERE dir = ?').get(dir)) throw new Error(`${dir} is already used by another model`);
		const from = modelPath(m);
		const to = modelPath({ dir });
		if (existsSync(to)) throw new Error(`${dir} already exists on disk`);
		const wasSeeding = m.status === 'ready' && m.gid;
		if (m.status === 'downloading') await pause(id); // paused files: sync leaves them alone while their gid is gone
		for (const gid of new Set([m.gid, ...getFiles(id).map((f) => f.gid)].filter(Boolean))) {
			await aria2('forceRemove', gid).catch(() => {});
			await aria2('removeDownloadResult', gid).catch(() => {});
		}
		getDb().query('UPDATE models SET gid = NULL WHERE id = ?').run(id);
		getDb().query("UPDATE files SET gid = NULL WHERE model_id = ? AND status != 'done'").run(id); // resume adds them again
		mkdirSync(dirname(to), { recursive: true });
		if (existsSync(from)) renameSync(from, to); // .aria2 control files go too: downloads continue, not restart
		pruneEmpty(dirname(from));
		getDb().query('UPDATE models SET dir = ? WHERE id = ?').run(dir, id);
		if (m.status === 'downloading') await resume(id);
		if (wasSeeding) await startTorrent(getModel(id)!, getFiles(id).filter((f) => f.selected && f.idx && f.status === 'done'));
	}
	getDb().query('UPDATE models SET kind = ?, family = ?, series = ?, task = ? WHERE id = ?').run(kind, family, series, c.task?.trim() || null, id);
}

/** Folders from before series (<kind>/<family>/<variant>) move to <kind>/<series>/<family>/<variant>. Needs aria2 up. */
export async function moveToSeries() {
	for (const m of getDb().query("SELECT * FROM models WHERE status != 'metadata'").all() as Model[]) {
		const parts = m.dir.split('/');
		if (parts.length !== 3 || !(KINDS as readonly string[]).includes(parts[0])) continue;
		await classify(m.id, m).catch((e) => console.error(`move ${m.dir}:`, e.message));
	}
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
	// after the first start files can only be added: started ones keep going (pause/resume handle them)
	if (m.status === 'picking') db.query('UPDATE files SET selected = 0 WHERE model_id = ?').run(id);
	const mark = db.query('UPDATE files SET selected = 1 WHERE id = ? AND model_id = ?');
	for (const fid of fileIds) mark.run(fid, id);
	const todo = getFiles(id).filter((f) => f.selected && (f.status === 'new' || f.status === 'error'));
	if (!todo.length) throw new Error('Pick at least one new file');

	const need = todo.reduce((s, f) => s + f.size - f.done_bytes, 0);
	const free = freeBytes();
	if (need > free) throw new Error(`Not enough disk space: need ${gb(need)}, free ${gb(free)}`);

	const viaTorrent = torrentPath(m) ? todo.filter((f) => f.idx) : [];
	if (viaTorrent.length) await startTorrent(m, getFiles(id).filter((f) => f.selected && f.idx)); // done ones keep seeding
	for (const f of todo) if (!viaTorrent.includes(f)) await addFile(m, f);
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
		else if (rows.some((f) => f.idx) && torrentPath(m)) await startTorrent(m, getFiles(id).filter((f) => f.selected && f.idx));
		else for (const f of rows) await addFile(m, f);
	}
	getDb().query("UPDATE models SET status = 'downloading', error = NULL WHERE id = ?").run(id);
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
		if (s.followedBy?.length) await loadMagnet(m, s.followedBy[0]).catch((e) => db.query("UPDATE models SET status = 'error', error = ? WHERE id = ?").run(e.message, m.id));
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

	// Finished models whose torrent still runs: upload stats; seed ratio reached or torrent gone -> stop
	const target = getSettings().seedRatio;
	const live = new Set<number>();
	for (const m of db.query("SELECT * FROM models WHERE gid IS NOT NULL AND status = 'ready'").all() as Model[]) {
		const s = await aria2('tellStatus', m.gid, ['status', 'uploadSpeed', 'uploadLength', 'completedLength', 'connections']).catch((e) =>
			/not found/i.test(e.message) ? { status: 'removed' } : null // aria2 down: keep the gid, try again
		);
		if (s?.status === 'active') {
			seeding.set(m.id, { up: Number(s.uploadSpeed), uploaded: Number(s.uploadLength), size: Number(s.completedLength), peers: Number(s.connections), target });
			live.add(m.id);
		} else if (s && s.status !== 'paused') await stopSeeding(m.id);
	}
	for (const id of seeding.keys()) if (!live.has(id)) seeding.delete(id);
}

/** Ends the upload; the files stay. Start (more files) adds the torrent again. */
export async function stopSeeding(id: number) {
	const m = getModel(id);
	if (m?.gid) for (const method of ['forceRemove', 'removeDownloadResult']) await aria2(method, m.gid).catch(() => {});
	getDb().query('UPDATE models SET gid = NULL WHERE id = ?').run(id);
	seeding.delete(id);
}

export async function applySettings() {
	const s = getSettings();
	await aria2('changeGlobalOption', {
		'max-overall-download-limit': String(Math.round(s.speedLimitMbit * 125_000)), // Mbit/s -> bytes/s, 0 = no limit
		'max-concurrent-downloads': String(s.maxConcurrent),
		'seed-ratio': String(s.seedRatio)
	});
}

/** Adds folders <kind>/<series>/<family>/<variant> under the models dir that the db doesn't know yet. */
export function scan() {
	const known = new Set((getDb().query('SELECT dir FROM models').all() as { dir: string }[]).map((r) => r.dir));
	const subdirs = (d: string) =>
		existsSync(join(ROOT, d)) ? readdirSync(join(ROOT, d), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name) : [];
	let added = 0;
	for (const kind of KINDS)
		for (const series of subdirs(kind))
			for (const family of subdirs(`${kind}/${series}`))
			for (const variant of subdirs(`${kind}/${series}/${family}`)) {
				const dir = `${kind}/${series}/${family}/${variant}`;
				if (known.has(dir)) continue;
				const files = (readdirSync(join(ROOT, dir), { recursive: true }) as string[])
					.filter((n) => !n.startsWith('.previews') && !n.endsWith('.aria2') && statSync(join(ROOT, dir, n)).isFile())
					.map((name) => ({ name, size: statSync(join(ROOT, dir, name)).size }));
				if (!files.length) continue;
				const { id } = insertModel(
					{ source: 'local', ref: dir, title: variant, revision: null, dir, kind, family, series, task: null, variant, description: null, description_type: null, meta: {}, tags: ['local'], nsfw: false },
					'ready'
				);
				insertFiles(id, files);
				getDb().query("UPDATE files SET selected = 1, status = 'done', done_bytes = size WHERE model_id = ?").run(id);
				added++;
			}
	return added;
}

export const gb = (n: number) => `${(n / 1e9).toFixed(2)} GB`;
