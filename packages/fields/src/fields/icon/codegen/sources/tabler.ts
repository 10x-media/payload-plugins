import { createRequire } from 'node:module'
import path from 'node:path'
import type { IconMeta, IconNode, IconNodeMap } from '../../../../types'
import type { LoadedIconSource } from '../types'

const require = createRequire(import.meta.url)

type TablerIconEntry = {
	name: string
	category: string
	tags: unknown[]
	styles: Record<string, unknown>
}

/**
 * `@tabler/icons` maps every subpath to `./icons/*`, so root JSON files are not
 * reachable by bare specifier. Anchor on a file the map does expose and walk
 * back to the package root for `file`.
 */
const rootJsonPath = (file: string): string => {
	const anchor = require.resolve('@tabler/icons/outline/heart.svg')
	return path.join(path.dirname(anchor), '..', '..', file)
}

/**
 * Tabler's node-data is mostly React-ready, but a few glyphs carry raw SVG attribute names
 * (`stroke-width` on a `<g>`), which React rejects as DOM properties. Camel-case them, leaving
 * `data-` and `aria-` as written.
 */
const reactAttributeName = (name: string): string =>
	name.startsWith('data-') || name.startsWith('aria-')
		? name
		: name.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase())

const reactNode = ([tag, attrs, children]: IconNode): IconNode => {
	const renamed: Record<string, string> = {}
	for (const [key, value] of Object.entries(attrs)) renamed[reactAttributeName(key)] = value
	return children ? [tag, renamed, children.map(reactNode)] : [tag, renamed]
}

/**
 * The invisible 24x24 box Tabler draws its icons on. A few glyphs in the node-data still
 * carry it, which `@tabler/icons-react` drops; dropping it here too keeps those glyphs'
 * markup identical to the component's.
 */
const isCanvasBox = ([tag, attrs]: IconNode): boolean =>
	tag === 'path' && attrs.stroke === 'none' && attrs.d === 'M0 0h24v24H0z'

/** Outline set only in v1; filled variants would double the manifest for little picker value. */
export const loadTablerSource = (): LoadedIconSource => {
	const json = require(rootJsonPath('icons.json')) as Record<string, TablerIconEntry>
	const entries = Object.values(json).filter((entry) => 'outline' in entry.styles)
	const icons: IconMeta[] = entries.map((entry) => ({
		name: entry.name,
		tags: entry.tags.filter((tag): tag is string => typeof tag === 'string'),
		categories: entry.category ? [entry.category.toLowerCase()] : [],
	}))
	// The outline node-data is keyed by the same bare kebab names as icons.json,
	// so no prefix normalization is needed for this package version.
	const raw = require(rootJsonPath('tabler-nodes-outline.json')) as IconNodeMap
	const nodes: IconNodeMap = {}
	for (const [name, iconNodes] of Object.entries(raw)) {
		nodes[name] = iconNodes.filter((node) => !isCanvasBox(node)).map(reactNode)
	}
	// Single icons render from shards of this node-data, so no module per icon is mapped and
	// @tabler/icons-react is not needed to render at all.
	return {
		attribution:
			'Glyph data from Tabler Icons (MIT). See THIRD_PARTY_NOTICES.md in @10x-media/fields.',
		icons,
		nodes,
		shards: true,
	}
}
