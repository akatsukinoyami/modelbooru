import { error } from '@sveltejs/kit';
import { getFiles, getModel, getSettings } from '#lib/server/db.ts';
import { freeBytes } from '#lib/server/models.ts';

export function load({ params }) {
	const model = getModel(Number(params.id));
	if (!model) error(404, 'Model not found');
	return { model: { ...model, meta: JSON.parse(model.meta) }, files: getFiles(model.id), free: freeBytes(), nsfwMode: getSettings().nsfwMode };
}
