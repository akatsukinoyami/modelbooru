import { error } from '@sveltejs/kit';
import { marked } from 'marked';
import { getFiles, getModel, getSettings, type Model } from '#lib/server/db.ts';
import { freeBytes } from '#lib/server/models.ts';

/** Description as one HTML page for a sandboxed iframe (no scripts). Relative links/images point at the source repo. */
function descriptionHtml(m: Model, meta: Record<string, any>) {
	if (!m.description) return null;
	const body =
		m.description_type === 'markdown' ? (marked.parse(m.description.replace(/^\s*---\n[\s\S]*?\n---\n/, '')) as string) : m.description;
	const base = m.source === 'hf' || m.source === 'modelscope' ? `${meta.url}/resolve/${m.revision}/` : (meta.url ?? '');
	return `<!doctype html><meta charset="utf-8"><base href="${base}" target="_blank">
<style>body{font:14px/1.6 system-ui,sans-serif;margin:1rem;color:#222;overflow-wrap:anywhere}img{max-width:100%}pre{overflow:auto;background:#f4f4f4;padding:.75rem}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:.25rem .5rem}</style>
${body}`;
}

export function load({ params }) {
	const model = getModel(Number(params.id));
	if (!model) error(404, 'Model not found');
	const meta = JSON.parse(model.meta);
	return {
		model: { ...model, meta, description: null },
		descriptionHtml: descriptionHtml(model, meta),
		files: getFiles(model.id),
		free: freeBytes(),
		nsfwMode: getSettings().nsfwMode
	};
}
