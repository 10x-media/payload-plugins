import { sharedVitestConfig } from '@10x-media/vitest-config/vitest.shared'
import { mergeConfig } from 'vitest/config'

// Live checks against a real Bunny test zone, keyed by `dev/.env`. Never part of `test`.
export default mergeConfig(sharedVitestConfig, {
	test: {
		include: ['tests/live/**/*.live.spec.ts'],
		testTimeout: 120_000,
	},
})
