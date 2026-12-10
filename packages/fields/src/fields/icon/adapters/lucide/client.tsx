'use client'

import { createNodesLoader, createShardedAdapterComponents } from '../../client/generatedAdapter'
import { lucideGlyphStyle } from './glyphStyle'

const { Assets, Icon } = createShardedAdapterComponents({
	loadIconNodes: (name) => import('./generated/shards').then((m) => m.loadIconNodes(name)),
	loadManifest: () => import('./generated/manifest').then((m) => m.manifest),
	style: lucideGlyphStyle,
})

export const LucideAdapterIcon = Icon
export const LucideAdapterAssets = Assets

export const LucideAdapterNodes = createNodesLoader(() =>
	import('./generated/nodes').then((m) => m.nodes)
)
