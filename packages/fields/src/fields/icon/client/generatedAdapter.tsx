'use client'

import type { ComponentType, CSSProperties } from 'react'
import React, { Suspense, useEffect, useRef } from 'react'
import type { IconManifest, IconNode, IconNodeMap } from '../../../types'
import { createGlyphComponent, type GlyphStyle } from '../react/glyph'
import type {
	AdapterAssetsProps,
	AdapterIconProps,
	AdapterNodesProps,
} from '../shared/adapterComponents'

/**
 * Builds an `AdapterNodesProps` component that lazily imports a library's bulk
 * node-data once and hands it back through `onReady`. The drawer renders every
 * cell from this data as inline SVG, so scrolling a large library never triggers
 * the per-icon dynamic imports the `Icon` component would. The import lives
 * inside this factory, keeping the node-data off every static bundle graph.
 */
export const createNodesLoader = (
	loadNodes: () => Promise<IconNodeMap>
): ComponentType<AdapterNodesProps> => {
	const Nodes: ComponentType<AdapterNodesProps> = ({ onReady }) => {
		const onReadyRef = useRef(onReady)
		onReadyRef.current = onReady
		useEffect(() => {
			let live = true
			void loadNodes().then((nodes) => {
				if (live) {
					onReadyRef.current(nodes)
				}
			})
			return () => {
				live = false
			}
		}, [])
		return null
	}
	return Nodes
}

/** The prop surface the codegen'd import maps expose, widened by `style` for libraries sized through CSS. */
type GeneratedIconProps = { className?: string; size?: number | string; style?: CSSProperties }

type GeneratedIconComponent = ComponentType<GeneratedIconProps>

type CreateArgs = {
	loadManifest: () => Promise<IconManifest>
	loadImports: () => Promise<Record<string, () => Promise<{ default: GeneratedIconComponent }>>>
	iconProps: (args: { className?: string; size: number }) => GeneratedIconProps
}

const Empty: GeneratedIconComponent = () => null

/** Loads a library's manifest once and hands it back through `onReady`. */
const createAssets = (
	loadManifest: () => Promise<IconManifest>
): ComponentType<AdapterAssetsProps> => {
	const Assets: ComponentType<AdapterAssetsProps> = ({ onReady }) => {
		const onReadyRef = useRef(onReady)
		onReadyRef.current = onReady
		useEffect(() => {
			let live = true
			void loadManifest().then((manifest) => {
				if (live) {
					onReadyRef.current(manifest)
				}
			})
			return () => {
				live = false
			}
		}, [])
		return null
	}
	return Assets
}

/** Suspends on a per-name lazy component, with a placeholder the icon's size while it loads. */
const createLazyIcon = (
	lazyFor: (name: string) => ComponentType<{ className?: string; size: number }>
): ComponentType<AdapterIconProps> => {
	const Icon: ComponentType<AdapterIconProps> = ({ className, name, size = 20 }) => {
		const Component = lazyFor(name)
		return (
			<Suspense
				fallback={
					<span
						aria-hidden
						className="tenx-icon-placeholder"
						style={{ height: size, width: size }}
					/>
				}
			>
				<Component className={className} size={size} />
			</Suspense>
		)
	}
	return Icon
}

/**
 * Builds the `Icon`/`Assets` pair for an adapter whose glyphs come from generated
 * shards of node-data. Showing one icon loads the shard that holds it and draws it with
 * the library's `GlyphStyle`, so a library is tens of chunks rather than one per icon,
 * and each glyph renders the markup the library's own component would.
 */
export const createShardedAdapterComponents = ({
	loadIconNodes,
	loadManifest,
	style,
}: {
	loadIconNodes: (name: string) => Promise<IconNode[] | null>
	loadManifest: () => Promise<IconManifest>
	style: GlyphStyle
}): {
	Assets: ComponentType<AdapterAssetsProps>
	Icon: ComponentType<AdapterIconProps>
} => {
	const cache = new Map<string, ComponentType<{ className?: string; size: number }>>()
	const lazyFor = (name: string) => {
		let component = cache.get(name)
		if (!component) {
			component = React.lazy(async () => {
				const nodes = await loadIconNodes(name)
				return { default: nodes ? createGlyphComponent(name, nodes, style) : Empty }
			})
			cache.set(name, component)
		}
		return component
	}
	return { Assets: createAssets(loadManifest), Icon: createLazyIcon(lazyFor) }
}

/**
 * Builds the `Icon`/`Assets` pair for an adapter whose glyphs come from a
 * generated import map. Every icon is its own lazy chunk, so an admin bundle
 * only ever downloads the glyphs it renders. Adapters differ solely in how they
 * take size, hence `iconProps`.
 */
export const createGeneratedAdapterComponents = ({
	iconProps,
	loadImports,
	loadManifest,
}: CreateArgs): {
	Assets: ComponentType<AdapterAssetsProps>
	Icon: ComponentType<AdapterIconProps>
} => {
	const cache = new Map<string, GeneratedIconComponent>()

	const lazyFor = (name: string): GeneratedIconComponent => {
		let component = cache.get(name)
		if (!component) {
			component = React.lazy(async () => {
				const imports = await loadImports()
				const load = imports[name]
				return load ? await load() : { default: Empty }
			})
			cache.set(name, component)
		}
		return component
	}

	const Icon: ComponentType<AdapterIconProps> = ({ className, name, size = 20 }) => {
		const Component = lazyFor(name)
		return (
			<Suspense
				fallback={
					<span
						aria-hidden
						className="tenx-icon-placeholder"
						style={{ height: size, width: size }}
					/>
				}
			>
				<Component {...iconProps({ className, size })} />
			</Suspense>
		)
	}

	const Assets: ComponentType<AdapterAssetsProps> = ({ onReady }) => {
		const onReadyRef = useRef(onReady)
		onReadyRef.current = onReady
		useEffect(() => {
			let live = true
			void loadManifest().then((manifest) => {
				if (live) {
					onReadyRef.current(manifest)
				}
			})
			return () => {
				live = false
			}
		}, [])
		return null
	}

	return { Assets, Icon }
}
