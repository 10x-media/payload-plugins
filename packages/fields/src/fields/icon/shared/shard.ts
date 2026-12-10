/**
 * Icons a shard holds at most, on average. Small enough that showing one icon costs a
 * request of a few KB, large enough that a library is tens of modules rather than one
 * per icon: a bundler compiles and caches every `import()` target separately, so a
 * module per icon meant thousands of chunks in each graph that rendered an icon.
 */
export const ICONS_PER_SHARD = 150

export const shardCountFor = (iconCount: number): number =>
	Math.max(1, Math.ceil(iconCount / ICONS_PER_SHARD))

/**
 * The shard an icon lives in: 32-bit FNV-1a over the name's UTF-16 code units. The
 * generated `shards.ts` inlines `SHARD_OF_SOURCE`, the same function as text, so the
 * runtime finds an icon in the shard the codegen put it in without shipping an index
 * of every name. Change one and the other must change with it; the codegen tests load
 * every bundled icon back through the generated module to hold them together.
 */
export const shardOf = (name: string, count: number): number => {
	let hash = 0x811c9dc5
	for (let index = 0; index < name.length; index += 1) {
		hash ^= name.charCodeAt(index)
		hash = Math.imul(hash, 0x01000193)
	}
	return (hash >>> 0) % count
}

/** `shardOf` as emitted into a generated module, which must stand alone with no import. */
export const SHARD_OF_SOURCE = `const shardOf = (name: string, count: number): number => {
	let hash = 0x811c9dc5
	for (let index = 0; index < name.length; index += 1) {
		hash ^= name.charCodeAt(index)
		hash = Math.imul(hash, 0x01000193)
	}
	return (hash >>> 0) % count
}`
