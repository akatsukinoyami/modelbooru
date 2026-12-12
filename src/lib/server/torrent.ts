import { createHash } from 'node:crypto';
import { openSync, readSync, closeSync } from 'node:fs';

type B = number | Buffer | B[] | { [k: string]: B };

/** Bencode decoder: strings stay Buffers (piece hashes are binary). */
export function bdecode(buf: Buffer, raw: { info?: Buffer } = {}): B {
	let i = 0;
	let depth = 0;
	const next = (): B => {
		const c = buf[i];
		if (c === 0x69) { // i<n>e
			const end = buf.indexOf(0x65, i);
			const n = Number(buf.toString('latin1', i + 1, end));
			i = end + 1;
			return n;
		}
		if (c === 0x6c || c === 0x64) { // l...e, d...e
			i++;
			depth++;
			const list: B[] = [];
			while (buf[i] !== 0x65) {
				if (i >= buf.length) throw new Error('Bad torrent file');
				const start = i;
				list.push(next());
				// the info hash is the SHA-1 of the info dict's own bytes
				if (c === 0x64 && depth === 1 && list.length % 2 === 0 && String(list[list.length - 2]) === 'info') raw.info = buf.subarray(start, i);
			}
			i++;
			depth--;
			if (c === 0x6c) return list;
			const d: Record<string, B> = {};
			for (let k = 0; k < list.length; k += 2) d[(list[k] as Buffer).toString('utf8')] = list[k + 1];
			return d;
		}
		const colon = buf.indexOf(0x3a, i);
		if (colon < 0) throw new Error('Bad torrent file');
		const len = Number(buf.toString('latin1', i, colon));
		i = colon + 1 + len;
		return buf.subarray(colon + 1, i);
	};
	return next();
}

/**
 * True when sample pieces (first, middle, last) that lie wholly inside torrent file `idx` (1-based, aria2 order)
 * have the torrent's SHA-1 in the local file. Guards seeding: aria2 would write the torrent's data into a different file.
 * shortcut: 3 samples miss a file that differs only in a few other pieces; hash every piece if that ever happens.
 */
export function samePieces(torrent: Buffer, idx: number, path: string): boolean {
	const info = (bdecode(torrent) as Record<string, any>).info;
	const pl: number = info['piece length'];
	const pieces: Buffer = info.pieces;
	const lengths: number[] = info.files ? info.files.map((f: any) => f.length) : [info.length];
	if (!lengths[idx - 1]) return false;
	const off = lengths.slice(0, idx - 1).reduce((a, b) => a + b, 0);
	const first = Math.ceil(off / pl);
	const last = Math.floor((off + lengths[idx - 1]) / pl) - 1;
	if (last < first) return false; // no whole piece inside: cannot tell
	const fd = openSync(path, 'r');
	try {
		const buf = Buffer.alloc(pl);
		return [...new Set([first, Math.floor((first + last) / 2), last])].every((k) => {
			if (readSync(fd, buf, 0, pl, k * pl - off) !== pl) return false;
			return createHash('sha1').update(buf).digest().equals(pieces.subarray(k * 20, k * 20 + 20));
		});
	} finally {
		closeSync(fd);
	}
}

/** What we need from a .torrent: info hash, name, files in aria2 order (1-based idx, pad files left out). */
export function parseTorrent(buf: Buffer) {
	const raw: { info?: Buffer } = {};
	const info = (bdecode(buf, raw) as Record<string, any>).info;
	if (!info || !raw.info) throw new Error('Bad torrent file: no info');
	const name = String(info['name.utf-8'] ?? info.name);
	const list: { length: number; path?: Buffer[]; 'path.utf-8'?: Buffer[]; attr?: Buffer }[] = info.files ?? [{ length: info.length }];
	return {
		infoHash: createHash('sha1').update(raw.info).digest('hex'),
		name,
		files: list.flatMap((f, k) => {
			if (String(f.attr ?? '').includes('p')) return []; // BEP 47 padding
			const inner = (f['path.utf-8'] ?? f.path)?.map(String).join('/');
			// path: what aria2 puts after a web seed URL; inner: the path inside the torrent folder
			return [{ idx: k + 1, path: inner ? `${name}/${inner}` : name, inner: inner ?? name, size: f.length }];
		})
	};
}
