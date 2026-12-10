import type { ComponentType, ReactNode } from 'react'
import { createElement } from 'react'
import type { IconNode } from '../../../types'
import type { IconRenderProps } from './types'

/**
 * How a library draws a single icon: the SVG attributes, the classes and the
 * accessibility default its own React component applies. A glyph drawn with a
 * library's style renders the same markup as that library's per-icon component,
 * so swapping the component for node-data changes no page.
 */
export type GlyphStyle = {
	/** Attributes every glyph carries, in the order the library's component emits them. */
	attributes: Record<string, number | string>
	/** The `class` the library's component gives icon `name` with the caller's `className`. */
	className: (name: string, className?: string) => string
	/**
	 * Mark the glyph `aria-hidden` when the caller passes no `aria-*`, `role` or `title`,
	 * as lucide-react does. Tabler leaves that to the caller.
	 */
	ariaHiddenByDefault?: boolean
	/** Size used when the caller passes none: both libraries draw at 24. */
	defaultSize?: number
}

const renderNodes = (nodes: IconNode[]): ReactNode[] =>
	nodes.map(([tag, attrs, children], index) =>
		createElement(tag, { key: index, ...attrs }, children ? renderNodes(children) : undefined)
	)

/** lucide-react's own test: any accessibility prop, even one passed as undefined, counts. */
const hasA11yProp = (props: Record<string, unknown>): boolean => {
	for (const prop in props) {
		if (prop.startsWith('aria-') || prop === 'role' || prop === 'title') return true
	}
	return false
}

/**
 * One icon as a component, drawn from its node-data. Plain `createElement` with no
 * hooks, so the same component renders in a server component and on the client.
 */
export const createGlyphComponent = (
	name: string,
	nodes: IconNode[],
	style: GlyphStyle
): ComponentType<IconRenderProps> => {
	const children = renderNodes(nodes)
	const Glyph: ComponentType<IconRenderProps> = ({ className, size, ...rest }) => {
		const resolvedSize = size ?? style.defaultSize ?? 24
		return createElement(
			'svg',
			{
				...style.attributes,
				width: resolvedSize,
				height: resolvedSize,
				className: style.className(name, className),
				...(style.ariaHiddenByDefault && !hasA11yProp(rest) ? { 'aria-hidden': 'true' } : {}),
				...rest,
			},
			children
		)
	}
	Glyph.displayName = `Glyph(${name})`
	return Glyph
}
