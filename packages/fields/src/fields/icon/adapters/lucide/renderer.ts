import { createGlyphComponent } from '../../react/glyph'
import type { IconRendererAdapter } from '../../react/types'
import { lucideGlyphStyle } from './glyphStyle'

export const lucideRenderer = (): IconRendererAdapter => ({
	slug: 'lucide',
	loadIcon: async (name) => {
		const nodes = await (await import('./generated/shards')).loadIconNodes(name)
		return nodes ? createGlyphComponent(name, nodes, lucideGlyphStyle) : null
	},
})
