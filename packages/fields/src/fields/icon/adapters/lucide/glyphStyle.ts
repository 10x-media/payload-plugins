import type { GlyphStyle } from '../../react/glyph'

// lucide-react 0.561's class helpers (ISC), copied so a glyph carries the classes its
// component does without importing lucide-react.
const toKebabCase = (value: string): string =>
	value.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
const toCamelCase = (value: string): string =>
	value.replace(/^([A-Z])|[\s-_]+(\w)/g, (_match, p1?: string, p2?: string) =>
		p2 ? p2.toUpperCase() : (p1 ?? '').toLowerCase()
	)
const toPascalCase = (value: string): string => {
	const camel = toCamelCase(value)
	return camel.charAt(0).toUpperCase() + camel.slice(1)
}
const mergeClasses = (...classes: (string | undefined)[]): string =>
	classes
		.filter(
			(className, index, array) =>
				Boolean(className) && className?.trim() !== '' && array.indexOf(className) === index
		)
		.join(' ')
		.trim()

/** lucide-react's `Icon` with `createLucideIcon`'s classes: `lucide lucide-<kebab> lucide-<name>`. */
export const lucideGlyphStyle: GlyphStyle = {
	attributes: {
		xmlns: 'http://www.w3.org/2000/svg',
		width: 24,
		height: 24,
		viewBox: '0 0 24 24',
		fill: 'none',
		stroke: 'currentColor',
		strokeWidth: 2,
		strokeLinecap: 'round',
		strokeLinejoin: 'round',
	},
	className: (name, className) =>
		mergeClasses(
			'lucide',
			mergeClasses(`lucide-${toKebabCase(toPascalCase(name))}`, `lucide-${name}`, className)
		),
	ariaHiddenByDefault: true,
}
