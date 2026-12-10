import type { IconMeta, IconNodeMap } from '../../../types'

export type IconImportSpec = { module: string; exportName?: string }

export type CustomIconSource = {
	icons: IconMeta[]
	/** Omit when the library has its own dynamic loader (no imports.ts is emitted). */
	importFor?: (icon: IconMeta) => IconImportSpec
	/**
	 * Bulk glyph node-data keyed by icon name. Present emits `nodes.ts` for the
	 * drawer to render inline SVG without per-icon imports; omit for libraries the
	 * drawer renders through the per-icon `Icon` component (e.g. radix).
	 */
	nodes?: IconNodeMap
	/**
	 * Also split `nodes` into shards (`shards.ts` plus `shards/`), from which a single
	 * icon renders by loading one small shard. Lets a library render without a module per
	 * icon, so it needs no `importFor`. Requires `nodes`.
	 */
	shards?: boolean
	/**
	 * Where the glyph data comes from and under which license, written into the header of
	 * every emitted file: `'Glyph data from Lucide (ISC).'`. May not contain `*\/`.
	 */
	attribution?: string
}

export type IconManifestSource = 'lucide' | 'radix' | 'tabler' | CustomIconSource

export type GenerateIconManifestOptions = {
	source: IconManifestSource
	/**
	 * Directory receiving `manifest.ts`, plus `imports.ts` when the source maps imports,
	 * `nodes.ts` when it carries node-data and `shards.ts` with `shards/` when it asks for
	 * shards. `shards/` is owned by the codegen and replaced whole on every run.
	 */
	outDir: string
	/**
	 * Emit icons without categories when a source cannot fetch its category
	 * metadata. Off by default so an offline or upstream-changed run fails loudly
	 * instead of quietly overwriting committed output with the categories dropped.
	 */
	allowMissingCategories?: boolean
	/**
	 * Command named in the generated-file header so a reader runs the right regen.
	 * Defaults to `pnpm generate:manifests`; a BYO source pass its own script.
	 */
	regenCommand?: string
}

export type LoadedIconSource = {
	icons: IconMeta[]
	importFor?: (icon: IconMeta) => IconImportSpec
	nodes?: IconNodeMap
	shards?: boolean
	attribution?: string
}
