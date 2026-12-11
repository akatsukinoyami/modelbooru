import { getSettings } from '#lib/server/db.ts';

export const load = () => ({ settings: getSettings() });
