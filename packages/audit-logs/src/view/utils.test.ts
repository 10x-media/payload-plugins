import { describe, expect, it } from 'vitest'

import {
	apiBadgeClass,
	apiLabel,
	buildParams,
	dayBound,
	formatValue,
	isLongValue,
	matchingRange,
	rangeStart,
	resolveUser,
} from './utils'

describe('resolveUser', () => {
	const titles = { admins: 'email', users: 'name' }

	it('returns nothing when nobody is recorded', () => {
		expect(resolveUser(null, titles)).toBeUndefined()
		expect(resolveUser(undefined, titles)).toBeUndefined()
		expect(resolveUser({ relationTo: null, value: null }, titles)).toBeUndefined()
	})

	it('reads the title field of the user the view put in value', () => {
		const user = { relationTo: 'admins', value: { id: 1, email: 'a@b.c' } }
		expect(resolveUser(user, titles)).toEqual({
			deleted: false,
			id: '1',
			label: 'a@b.c',
			slug: 'admins',
		})
	})

	it('falls back to the id when the title field is empty', () => {
		expect(resolveUser({ relationTo: 'admins', value: { id: 1 } }, titles)?.label).toBe('1')
	})

	it('marks a value still holding the id as a deleted user', () => {
		expect(resolveUser({ relationTo: 'admins', value: '7' }, titles)).toEqual({
			deleted: true,
			id: '7',
			label: '7',
			slug: 'admins',
		})
	})
})

describe('formatValue', () => {
	it('shows a dash for nothing', () => {
		expect(formatValue(null)).toBe('—')
		expect(formatValue(undefined)).toBe('—')
	})

	it('leaves strings alone and stringifies primitives', () => {
		expect(formatValue('text')).toBe('text')
		expect(formatValue(7)).toBe('7')
		expect(formatValue(false)).toBe('false')
	})

	it('pretty-prints anything structured', () => {
		expect(formatValue({ a: 1 })).toBe('{\n  "a": 1\n}')
	})
})

describe('isLongValue', () => {
	it('is false for primitives regardless of length', () => {
		expect(isLongValue('x'.repeat(200))).toBe(false)
		expect(isLongValue(null)).toBe(false)
	})

	it('is true only once a structure is big enough to need its own block', () => {
		expect(isLongValue({ a: 1 })).toBe(false)
		expect(isLongValue({ note: 'x'.repeat(100) })).toBe(true)
	})
})

describe('buildParams', () => {
	it('is empty when nothing is filtered', () => {
		expect(buildParams({})).toBe('')
	})

	it('repeats a key per value for multi-selects', () => {
		expect(buildParams({ collections: ['posts', 'pages'] })).toBe(
			'collection=posts&collection=pages'
		)
		expect(buildParams({ operations: ['create', 'delete'] })).toBe(
			'operation=create&operation=delete'
		)
	})

	it('repeats documents, users and groups too', () => {
		expect(
			buildParams({ documents: ['posts:42', '7'], users: ['users:1'], groups: ['import-7'] })
		).toBe('documentId=posts%3A42&documentId=7&userId=users%3A1&group=import-7')
	})

	it('puts declared filters under their prefix', () => {
		expect(buildParams({ custom: { department: ['a', 'b'] } })).toBe(
			'f.department=a&f.department=b'
		)
	})

	it('leaves page one out of the URL', () => {
		expect(buildParams({}, 1)).toBe('')
		expect(buildParams({}, 2)).toBe('page=2')
	})

	it('carries the limit when one is set', () => {
		expect(buildParams({}, 1, 50)).toBe('limit=50')
	})

	it('encodes a date range', () => {
		expect(buildParams({ dateFrom: '2026-01-01', dateTo: '2026-02-01' })).toBe(
			'dateFrom=2026-01-01&dateTo=2026-02-01'
		)
	})
})

describe('apiBadgeClass', () => {
	it('lowercases the value core sets', () => {
		expect(apiBadgeClass('REST')).toBe('al-badge--api-rest')
		expect(apiBadgeClass('GraphQL')).toBe('al-badge--api-graphql')
		expect(apiBadgeClass('local')).toBe('al-badge--api-local')
	})

	it('names a value core never defines', () => {
		expect(apiBadgeClass('MCP')).toBe('al-badge--api-mcp')
	})

	// The field is free text, so nothing stops a plugin storing a value with a space or a
	// quote in it, and that must not escape into the class attribute.
	it('folds anything that would not survive in a class name', () => {
		expect(apiBadgeClass('MCP Server')).toBe('al-badge--api-mcp-server')
		expect(apiBadgeClass('a"b')).toBe('al-badge--api-a-b')
	})
})

describe('apiLabel', () => {
	it('uses the label the host declared', () => {
		expect(apiLabel('MCP', { MCP: 'MCP Server' })).toBe('MCP Server')
	})

	it('shows an undeclared value as it was stored', () => {
		expect(apiLabel('MCP', {})).toBe('MCP')
	})

	it('does not reach an inherited property', () => {
		expect(apiLabel('constructor', {})).toBe('constructor')
		expect(apiLabel('toString', {})).toBe('toString')
	})
})

describe('rangeStart', () => {
	it('subtracts the preset window from now', () => {
		const now = Date.parse('2026-10-02T12:00:00.000Z')
		expect(rangeStart('24h', now)).toBe('2026-10-01T12:00:00.000Z')
		expect(rangeStart('7d', now)).toBe('2026-09-25T12:00:00.000Z')
		expect(rangeStart('30d', now)).toBe('2026-09-02T12:00:00.000Z')
	})
})

describe('dayBound', () => {
	it('starts the day at midnight where the viewer is', () => {
		const picked = new Date('2026-10-02T12:00:00.000Z')
		expect(dayBound(picked, 'dateFrom')).toBe(new Date(2026, 9, 2).toISOString())
	})

	it('ends every day of a year right before the next one starts', () => {
		const picked = (day: number) => new Date(Date.UTC(2026, 0, day, 12))
		for (let day = 1; day <= 365; day++) {
			const end = Date.parse(dayBound(picked(day), 'dateTo'))
			expect(Date.parse(dayBound(picked(day + 1), 'dateFrom')) - end).toBe(1)
		}
	})
})

describe('matchingRange', () => {
	const now = Date.parse('2026-10-02T12:00:00.000Z')

	it('recognises a preset start, with a little slack', () => {
		expect(matchingRange('2026-09-25T12:00:00.000Z', undefined, now)).toBe('7d')
		expect(matchingRange('2026-09-25T12:30:00.000Z', undefined, now)).toBe('7d')
	})

	it('is nothing for an end date or a start far from any preset', () => {
		expect(matchingRange('2026-09-25T12:00:00.000Z', '2026-09-30', now)).toBeUndefined()
		expect(matchingRange('2026-09-20T12:00:00.000Z', undefined, now)).toBeUndefined()
	})
})
