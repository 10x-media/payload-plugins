import * as tablerIcons from '@tabler/icons-react'
import dynamicIconImports from 'lucide-react/dynamicIconImports'
import type { ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { IconRenderProps } from '../react/types'
import { lucideRenderer } from './lucide/renderer'
import { tablerRenderer } from './tabler/renderer'

/**
 * Single lucide and tabler icons render from shards of node-data instead of each
 * library's per-icon component. These hold the markup identical, for every icon, with
 * each prop shape the renderers are called with: the libraries' components are still
 * dev dependencies here, so they are the reference.
 */

const PROP_SHAPES: { label: string; props: IconRenderProps }[] = [
	{ label: 'no props', props: {} },
	{ label: 'decorative, as createRscIcon calls it', props: { 'aria-hidden': true, size: 20 } },
	{
		label: 'labelled with a class',
		props: {
			'aria-hidden': undefined,
			'aria-label': 'Label',
			className: 'icon-class',
			role: 'img',
			size: 32,
		},
	},
]

const markupOf = (Component: ComponentType<IconRenderProps>, props: IconRenderProps): string =>
	renderToStaticMarkup(<Component {...props} />)

const pascal = (name: string): string =>
	name
		.split('-')
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join('')

describe('shard glyphs render what the library components render', () => {
	it('every tabler icon', async () => {
		const { manifest } = await import('./tabler/generated/manifest')
		const renderer = tablerRenderer()
		const library = tablerIcons as unknown as Record<string, ComponentType<IconRenderProps>>
		const mismatches: string[] = []
		for (const { name } of manifest.icons) {
			const reference = library[`Icon${pascal(name)}`]
			const glyph = await renderer.loadIcon(name)
			if (!reference || !glyph) {
				mismatches.push(`${name}: ${reference ? 'no glyph' : 'no reference component'}`)
				continue
			}
			for (const { label, props } of PROP_SHAPES) {
				if (markupOf(glyph, props) !== markupOf(reference, props)) {
					mismatches.push(`${name} (${label})`)
				}
			}
		}
		expect(manifest.icons.length).toBeGreaterThan(4000)
		expect(mismatches.slice(0, 20)).toEqual([])
	})

	it('every lucide icon', async () => {
		const { manifest } = await import('./lucide/generated/manifest')
		const renderer = lucideRenderer()
		const imports = dynamicIconImports as Record<
			string,
			() => Promise<{ default: ComponentType<IconRenderProps> }>
		>
		const mismatches: string[] = []
		for (const { name } of manifest.icons) {
			const load = imports[name]
			const glyph = await renderer.loadIcon(name)
			if (!load || !glyph) {
				mismatches.push(`${name}: ${load ? 'no glyph' : 'no reference component'}`)
				continue
			}
			const reference = (await load()).default
			for (const { label, props } of PROP_SHAPES) {
				if (markupOf(glyph, props) !== markupOf(reference, props)) {
					mismatches.push(`${name} (${label})`)
				}
			}
		}
		expect(manifest.icons.length).toBeGreaterThan(1000)
		expect(mismatches.slice(0, 20)).toEqual([])
	})

	it('an unknown name resolves to null', async () => {
		expect(await tablerRenderer().loadIcon('no-such-icon')).toBeNull()
		expect(await lucideRenderer().loadIcon('constructor')).toBeNull()
	})
})
