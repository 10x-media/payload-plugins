import type { IconAdapter } from '../../../../types'

/** Tabler adapter (outline set). Glyphs render from bundled node-data; `@tabler/icons-react` is not needed. */
export const tablerAdapter = (): IconAdapter => ({
	slug: 'tabler',
	label: 'Tabler',
	loadManifest: () => import('./generated/manifest').then((m) => m.manifest),
	Icon: '@10x-media/fields/icon/adapters/tabler#TablerAdapterIcon',
	Assets: '@10x-media/fields/icon/adapters/tabler#TablerAdapterAssets',
	Nodes: '@10x-media/fields/icon/adapters/tabler#TablerAdapterNodes',
	version: 1,
})
