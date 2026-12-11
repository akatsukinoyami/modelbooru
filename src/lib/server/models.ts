import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { join, relative, resolve as resolvePath } from 'node:path';
import { quantOf } from '#lib/quant.ts';
import { aria2 } from './aria2';
import { getDb, getFiles, getModel, getSettings, MODELS_DIR, type File, type Model } from './db';
import { authOptions, resolve, type Resolved } from './sources';

const ROOT = resolvePath(MODELS_DIR);
export const modelPath = (m: Pick<Model, 'dir'>) => join(ROOT, m.dir);

/** Live download speed per model id, bytes/s. Kept in memory only. */
export const speeds = new Map<number, number>();

function insertModel(r: Omit<Resolved, 'files' | 'images'>, status: Model['status'], gid: string | null = null) {
	const existing = getDb().query('SELECT id FROM models WHERE dir = ?').get(r.dir) as { id: number } | null;
	if (existing) return { id: existing.id, existed: true };
	const { id } = getDb()
		.query(
			`INSERT INTO models (source, ref, title, revision, dir, description, description_type, meta, tags, nsfw, status, gid)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
		)
		.get(r.source, r.ref, r.title, r.revision, r.dir, r.description, r.description_type, JSON.stringify(r.meta), [...new Set(r.tags)].join(' '), r.nsfw ? 1 : 0, status, gid) as { id: number };
	return { id, existed: false };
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

export async function addLink(link: string): Promise<number> {
	if (link.startsWith('magnet:')) {
		const dn = new URLSearchParams(link.slice(link.indexOf('?'))).get('dn');
		return addTorrent(dn ?? 'magnet', (dir) => aria2('addUri', [link], { dir }));
	}
	const r = await resolve(link);
	const { id, existed } = insertModel(r, 'picking');
	if (existed) return id;
	insertFiles(id, r.files);
	mkdirSync(modelPath(r), { recursive: true });
	await savePreviews(id, modelPath(r), r.images);
	return id;
}

export async function addTorrentFile(name: string, base64: string) {
	return addTorrent(name.replace(/\.torrent$/, ''), (dir) => {
		writeFileSync(join(dir, 'source.torrent'), Buffer.from(base64, 'base64')); // kept so a lost download can be added again
		return aria2('addTorrent', base64, [], { dir, pause: 'true' });
	});
}

async function addTorrent(title: string, add: (dir: string) => Promise<string>) {
	const dir = `torrents/t${Date.now()}`;
	mkdirSync(join(ROOT, dir), { recursive: true }); // aria2 saves magnet metadata here only if the folder exists
	const gid = await add(join(ROOT, dir));
	const { id } = insertModel(
		{ source: 'torrent', ref: title, title, revision: null, dir, description: null, description_type: null, meta: {}, tags: ['torrent'], nsfw: false },
		'metadata',
		gid
	);
	return id;
}

/** After metadata is known: the torrent waits paused (pause-metadata) so the user can pick files. */
async function loadTorrentFiles(m: Model, gid: string) {
	const s = await aria2('tellStatus', gid, ['files', 'bittorrent']);
	const dir = modelPath(m);
	insertFiles(
		m.id,
		s.files.map((f: any) => ({ name: relative(dir, f.path), size: Number(f.length), idx: Number(f.index) }))
	);
	getDb().query("UPDATE models SET gid = ?, title = ?, status = 'picking' WHERE id = ?").run(gid, s.bittorrent?.info?.name ?? m.title, m.id);
}

export function freeBytes() {
	mkdirSync(ROOT, { recursive: true });
	const s = statfsSync(ROOT);
	return s.bavail * s.bsize;
}

async function addFile(m: Model, f: File) {
	const { uri, header } = authOptions(m, f.url!);
	const gid = await aria2('addUri', [uri], {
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

/** aria2 forgot the torrent: add it again from the saved .torrent (uploaded, or saved by aria2 for magnets). */
async function readdTorrent(m: Model) {
	const dir = modelPath(m);
	const t = readdirSync(dir).find((n) => n.endsWith('.torrent'));
	if (!t) throw new Error('No saved .torrent file. Delete this model and add the magnet again.');
	const selected = getFiles(m.id).filter((f) => f.selected);
	const gid = await aria2('addTorrent', readFileSync(join(dir, t)).toString('base64'), [], { dir, 'select-file': selected.map((f) => f.idx).join(',') });
	getDb().query('UPDATE models SET gid = ? WHERE id = ?').run(gid, m.id);
	for (const f of selected) getDb().query("UPDATE files SET gid = ?, status = CASE status WHEN 'done' THEN 'done' ELSE 'downloading' END WHERE id = ?").run(gid, f.id);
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
}

export async function applySettings() {
	const s = getSettings();
	await aria2('changeGlobalOption', {
		'max-overall-download-limit': String(Math.round(s.speedLimitMbit * 125_000)), // Mbit/s -> bytes/s, 0 = no limit
		'max-concurrent-downloads': String(s.maxConcurrent),
		'seed-ratio': String(s.seedRatio)
	});
}

/** Adds folders <a>/<b> under the models dir that the db doesn't know yet. */
export function scan() {
	const known = new Set((getDb().query('SELECT dir FROM models').all() as { dir: string }[]).map((r) => r.dir));
	let added = 0;
	for (const a of readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.'))) {
		for (const b of readdirSync(join(ROOT, a.name), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.'))) {
			const dir = `${a.name}/${b.name}`;
			if (known.has(dir)) continue;
			const files = (readdirSync(join(ROOT, dir), { recursive: true }) as string[])
				.filter((n) => !n.startsWith('.previews') && !n.endsWith('.aria2') && statSync(join(ROOT, dir, n)).isFile())
				.map((name) => ({ name, size: statSync(join(ROOT, dir, name)).size }));
			if (!files.length) continue;
			const { id } = insertModel(
				{ source: 'local', ref: dir, title: dir, revision: null, dir, description: null, description_type: null, meta: {}, tags: ['local'], nsfw: false },
				'ready'
			);
			insertFiles(id, files);
			getDb().query("UPDATE files SET selected = 1, status = 'done', done_bytes = size WHERE model_id = ?").run(id);
			added++;
		}
	}
	return added;
}

export const gb = (n: number) => `${(n / 1e9).toFixed(2)} GB`;
