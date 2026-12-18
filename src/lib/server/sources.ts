import { civitaiKind, familyOf, seg, type Kind } from '#lib/classify.ts';
import type { Model } from './db';

const HF_TOKEN = process.env.HF_TOKEN;
const CIVITAI_TOKEN = process.env.CIVITAI_TOKEN;

export type Resolved = {
	source: Model['source'];
	ref: string;
	title: string;
	revision: string | null;
	kind: Kind;
	family: string;
	task: string | null;
	variant: string; // leaf folder: dir = <kind>/<series>/<family>/<variant>
	description: string | null;
	description_type: Model['description_type'];
	meta: Record<string, unknown>;
	tags: string[];
	nsfw: boolean;
	files: { name: string; size: number; sha256: string | null; url: string; quant?: string }[];
	images: { url: string; nsfw: boolean }[];
};

const tag = (s: string) => s.toLowerCase().trim().replace(/\s+/g, '_');

async function getJson(url: string, headers: Record<string, string> = {}) {
	const res = await fetch(url, { headers });
	if (res.status === 401 || res.status === 403) throw new Error(`No access (${res.status}). Check the token, or accept the model terms on the site.`);
	if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
	return res.json();
}

export async function resolve(link: string): Promise<Resolved> {
	const url = new URL(link.trim());
	if (url.hostname === 'huggingface.co' || url.hostname === 'hf.co') return resolveHf(url);
	if (url.hostname.endsWith('civitai.com')) return resolveCivitai(url);
	if (/(^|\.)modelscope\.(cn|ai)$/.test(url.hostname)) return resolveModelScope(url);
	if (url.protocol === 'https:' || url.protocol === 'http:') return resolveUrl(url);
	throw new Error('Unknown link. Use a Hugging Face, ModelScope, Civitai, direct http(s) or magnet link.');
}

async function resolveHf(url: URL): Promise<Resolved> {
	const [owner, name] = url.pathname.split('/').filter(Boolean);
	if (!owner || !name) throw new Error('Expected https://huggingface.co/<owner>/<name>');
	const id = `${owner}/${name}`;
	const auth: Record<string, string> = HF_TOKEN ? { authorization: `Bearer ${HF_TOKEN}` } : {};
	const m = await getJson(`https://huggingface.co/api/models/${id}?blobs=true`, auth);
	if ((m.gated || m.private) && !HF_TOKEN) throw new Error('This model is gated or private. Set HF_TOKEN.');

	const readme = m.siblings.some((s: any) => s.rfilename === 'README.md')
		? await fetch(`https://huggingface.co/${id}/raw/${m.sha}/README.md`, { headers: auth }).then((r) => (r.ok ? r.text() : null))
		: null;
	const card = m.cardData ?? {};
	return {
		source: 'hf',
		ref: id,
		title: id,
		revision: m.sha,
		// LoRA repos say so in their tags (base_model:adapter:..., lora, peft)
		kind: (m.tags ?? []).some((t: string) => t === 'lora' || t === 'peft' || t.startsWith('base_model:adapter:')) ? 'lora' : 'model',
		family: familyOf(name, card.base_model),
		task: m.pipeline_tag ?? null,
		variant: `${seg(owner)}__${seg(name)}`,
		description: readme,
		description_type: 'markdown',
		meta: {
			url: `https://huggingface.co/${id}`,
			license: card.license,
			base_model: card.base_model,
			pipeline_tag: m.pipeline_tag,
			auth: Boolean(m.gated || m.private)
		},
		tags: [...(m.tags ?? []).filter((t: string) => !t.includes(':')), m.pipeline_tag].filter(Boolean).map(tag),
		nsfw: false,
		files: m.siblings.map((s: any) => ({
			name: s.rfilename,
			size: s.size ?? 0,
			sha256: s.lfs?.sha256 ?? null,
			url: `https://huggingface.co/${id}/resolve/${m.sha}/${s.rfilename.split('/').map(encodeURIComponent).join('/')}`
		})),
		images: []
	};
}

async function resolveCivitai(url: URL): Promise<Resolved> {
	const modelId = url.pathname.match(/\/models\/(\d+)/)?.[1];
	if (!modelId) throw new Error('Expected https://civitai.com/models/<id>');
	const auth: Record<string, string> = CIVITAI_TOKEN ? { authorization: `Bearer ${CIVITAI_TOKEN}` } : {};
	const m = await getJson(`https://civitai.com/api/v1/models/${modelId}`, auth);
	const versionId = url.searchParams.get('modelVersionId') ?? m.modelVersions?.[0]?.id;
	if (!versionId) throw new Error('This model has no versions.');
	const v = await getJson(`https://civitai.com/api/v1/model-versions/${versionId}`, auth);
	return {
		source: 'civitai',
		ref: `${modelId}@${versionId}`,
		title: `${m.name} — ${v.name}`,
		revision: String(versionId),
		kind: civitaiKind(m.type),
		family: v.baseModel ? seg(v.baseModel.toLowerCase()) : 'misc', // SDXL 1.0, Pony, Flux.1 D: what the file runs on
		task: /video|wan|hunyuan|ltx|mochi|cog/i.test(v.baseModel ?? '') ? 'text-to-video' : 'text-to-image',
		variant: seg(`${m.name}-${v.name}`),
		description: [m.description, v.description].filter(Boolean).join('<hr>') || null,
		description_type: 'html',
		meta: {
			url: `https://civitai.com/models/${modelId}?modelVersionId=${versionId}`,
			type: m.type,
			base_model: v.baseModel,
			trigger_words: v.trainedWords ?? [],
			allow_commercial_use: m.allowCommercialUse,
			creator: m.creator ? { name: m.creator.username, image: m.creator.image ?? null } : null
		},
		tags: [...(m.tags ?? []), m.type, v.baseModel].filter(Boolean).map(tag),
		nsfw: Boolean(m.nsfw),
		files: (v.files ?? []).map((f: any) => ({
			name: f.name,
			size: Math.round((f.sizeKB ?? 0) * 1024),
			sha256: f.hashes?.SHA256?.toLowerCase() ?? null,
			url: f.downloadUrl,
			// Civitai files of one version are variants (full/pruned, fp16/fp32, VAE): one group each
			quant: [f.metadata?.fp, f.metadata?.size, f.type].filter(Boolean).join(' ') || f.name
		})),
		images: (v.images ?? [])
			.filter((i: any) => i.type === 'image')
			.slice(0, 6)
			.map((i: any) => ({ url: i.url, nsfw: (i.nsfwLevel ?? 1) > 1 }))
	};
}

/** modelscope.cn and modelscope.ai have the same API, each on its own host. */
async function resolveModelScope(url: URL): Promise<Resolved> {
	const [, owner, name] = url.pathname.match(/\/models\/([^/]+)\/([^/]+)/) ?? [];
	if (!owner || !name) throw new Error('Expected https://modelscope.cn/models/<owner>/<name>');
	const id = `${owner}/${name}`;
	const api = `${url.origin}/api/v1/models/${id}`;
	// shortcut: public models only; gated/private need the SDK login flow, add when needed
	const m = (await getJson(api)).Data;
	if (!m) throw new Error('Model not found or not public');
	const files = (await getJson(`${api}/repo/files?Revision=master&Recursive=true`)).Data?.Files ?? [];
	return {
		source: 'modelscope',
		ref: `${url.host}:${id}`,
		title: id,
		revision: 'master', // files are pinned by sha256 instead
		kind: 'model',
		family: familyOf(name, m.BaseModel),
		task: m.Tasks?.[0]?.Name ?? null,
		variant: `${seg(owner)}__${seg(name)}`,
		description: m.ReadMeContent || null,
		description_type: 'markdown',
		meta: {
			url: `${url.origin}/models/${id}`,
			license: m.License,
			base_model: m.BaseModel ?? undefined,
			task: m.Tasks?.[0]?.Name
		},
		tags: [...(m.Tags ?? []), ...(m.Tasks ?? []).map((t: any) => t.Name)].filter((t) => typeof t === 'string' && t).map(tag),
		nsfw: false,
		files: files
			.filter((f: any) => f.Type === 'blob')
			.map((f: any) => ({
				name: f.Path,
				size: f.Size ?? 0,
				sha256: f.Sha256 ?? null,
				url: `${url.origin}/models/${id}/resolve/master/${f.Path.split('/').map(encodeURIComponent).join('/')}`
			})),
		images: []
	};
}

async function resolveUrl(url: URL): Promise<Resolved> {
	const name = decodeURIComponent(url.pathname.split('/').pop() || 'download');
	const head = await fetch(url, { method: 'HEAD', redirect: 'follow' }).catch(() => null);
	return {
		source: 'url',
		ref: url.href,
		title: name,
		revision: null,
		kind: 'model',
		family: 'misc',
		task: null,
		variant: seg(name.replace(/\.[^.]+$/, '')),
		description: null,
		description_type: null,
		meta: { url: url.href },
		tags: [],
		nsfw: false,
		files: [{ name: seg(name), size: Number(head?.headers.get('content-length') ?? 0), sha256: null, url: url.href }],
		images: []
	};
}

/** aria2 options that carry credentials. Added only at download time, never stored. */
export function authOptions(model: Model, fileUrl: string): { uri: string; header?: string[] } {
	if (model.source === 'hf' && HF_TOKEN && JSON.parse(model.meta).auth) return { uri: fileUrl, header: [`Authorization: Bearer ${HF_TOKEN}`] };
	if (model.source === 'civitai' && CIVITAI_TOKEN) {
		const u = new URL(fileUrl);
		u.searchParams.set('token', CIVITAI_TOKEN);
		return { uri: u.href };
	}
	return { uri: fileUrl };
}
