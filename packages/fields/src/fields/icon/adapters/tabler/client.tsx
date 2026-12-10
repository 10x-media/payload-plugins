'use client'

import { createNodesLoader, createShardedAdapterComponents } from '../../client/generatedAdapter'
import { tablerGlyphStyle } from './glyphStyle'

const { Assets, Icon } = createShardedAdapterComponents({
	loadIconNodes: (name) => import('./generated/shards').then((m) => m.loadIconNodes(name)),
	loadManifest: () => import('./generated/manifest').then((m) => m.manifest),
	style: tablerGlyphStyle,
})

export const TablerAdapterIcon = Icon
export const TablerAdapterAssets = Assets

export const TablerAdapterNodes = createNodesLoader(() =>
	import('./generated/nodes').then((m) => m.nodes)
)
