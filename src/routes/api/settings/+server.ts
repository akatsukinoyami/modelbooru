import { error, json } from '@sveltejs/kit';
import { saveSettings, type Settings } from '#lib/server/db.ts';
import { applySettings } from '#lib/server/models.ts';

export async function PUT({ request }) {
	const b = await request.json();
	const s: Settings = {
		seedRatio: Number(b.seedRatio),
		speedLimitMbit: Number(b.speedLimitMbit),
		maxConcurrent: Math.trunc(Number(b.maxConcurrent)),
		nsfwMode: b.nsfwMode
	};
	if (!(s.seedRatio >= 0 && s.speedLimitMbit >= 0 && s.maxConcurrent >= 1 && ['hide', 'blur', 'show'].includes(s.nsfwMode))) error(400, 'Invalid settings');
	saveSettings(s);
	await applySettings().catch((e) => error(502, `Saved, but aria2 did not accept it: ${e.message}`));
	return json({ ok: true });
}
