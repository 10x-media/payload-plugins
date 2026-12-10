import type { GlyphStyle } from '../../react/glyph'

/** @tabler/icons-react's outline component: `tabler-icon tabler-icon-<name>` plus the caller's class. */
export const tablerGlyphStyle: GlyphStyle = {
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
	// Joined as the component joins it, trailing space included when there is no className.
	className: (name, className) => ['tabler-icon', `tabler-icon-${name}`, className].join(' '),
}
