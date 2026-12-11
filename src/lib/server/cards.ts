/** Character cards (PNG with a tEXt "ccv3"/"chara" chunk, or JSON) and lorebooks (JSON with entries). */

function pngText(bytes: Uint8Array) {
	const sig = [137, 80, 78, 71, 13, 10, 26, 10];
	if (!sig.every((b, i) => bytes[i] === b)) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const text: Record<string, string> = {};
	for (let p = 8; p + 8 <= bytes.length; ) {
		const len = view.getUint32(p);
		const type = new TextDecoder().decode(bytes.subarray(p + 4, p + 8));
		if (type === 'tEXt') {
			const data = bytes.subarray(p + 8, p + 8 + len);
			const zero = data.indexOf(0);
			text[new TextDecoder('latin1').decode(data.subarray(0, zero))] = new TextDecoder('latin1').decode(data.subarray(zero + 1));
		}
		if (type === 'IEND') break;
		p += 12 + len;
	}
	return text;
}

export type Card = {
	kind: 'character' | 'lorebook';
	title: string;
	creator: string | null;
	tags: string[];
	description: string;
};

const section = (title: string, body: unknown) => (typeof body === 'string' && body.trim() ? `## ${title}\n\n${body.trim()}\n\n` : '');

export function readCard(fileName: string, bytes: Uint8Array): Card {
	const text = pngText(bytes);
	let json: any;
	try {
		if (text) {
			const raw = text.ccv3 ?? text.chara;
			if (!raw) throw new Error();
			json = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
		} else json = JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		throw new Error('Not a character card or lorebook. Expected a card PNG or a JSON file.');
	}
	const d = json.data ?? json;
	const fallback = fileName.replace(/\.[^.]+$/, '');

	if (d.entries && !d.first_mes) {
		const entries = Object.values(d.entries) as any[];
		return {
			kind: 'lorebook',
			title: d.name || fallback,
			creator: null,
			tags: [],
			description:
				section('Description', d.description) +
				`## Entries (${entries.length})\n\n` +
				entries.map((e) => `- **${[e.keys ?? e.key ?? []].flat().join(', ') || e.comment || '?'}**: ${String(e.content ?? '').slice(0, 200)}`).join('\n')
		};
	}
	if (d.first_mes === undefined && !String(json.spec ?? '').startsWith('chara_card')) throw new Error('Not a character card or lorebook.');
	return {
		kind: 'character',
		title: d.name || fallback,
		creator: d.creator || null,
		tags: Array.isArray(d.tags) ? d.tags.filter((t: unknown) => typeof t === 'string') : [],
		description:
			section('Creator notes', d.creator_notes) +
			section('Description', d.description) +
			section('Personality', d.personality) +
			section('Scenario', d.scenario) +
			section('First message', d.first_mes)
	};
}
