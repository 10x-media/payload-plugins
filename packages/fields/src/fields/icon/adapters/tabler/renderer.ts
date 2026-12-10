import { createGlyphComponent } from '../../react/glyph'
import type { IconRendererAdapter } from '../../react/types'
import { tablerGlyphStyle } from './glyphStyle'

export const tablerRenderer = (): IconRendererAdapter => ({
	slug: 'tabler',
	loadIcon: async (name) => {
		const nodes = await (await import('./generated/shards')).loadIconNodes(name)
		return nodes ? createGlyphComponent(name, nodes, tablerGlyphStyle) : null
	},
})
