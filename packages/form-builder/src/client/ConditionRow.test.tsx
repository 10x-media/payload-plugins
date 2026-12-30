import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConditionRow } from './ConditionRow'

type Option = { value: string }

vi.mock('@payloadcms/ui', () => ({
	Button: () => null,
	ReactSelect: ({
		options,
		value,
		onChange,
	}: {
		options: Option[]
		value?: Option | Option[]
		onChange: (option: Option) => void
	}) => (
		<select
			value={(Array.isArray(value) ? value[0] : value)?.value ?? ''}
			onChange={(event) => onChange({ value: event.target.value })}
		>
			<option value="">Select a value</option>
			{options.map((option) => (
				<option key={option.value} value={option.value}>
					{option.value}
				</option>
			))}
		</select>
	),
}))
vi.mock('../translations/useTranslation', () => ({
	useTranslation: () => ({ t: String, i18n: { t: String } }),
}))

afterEach(cleanup)

describe('boolean condition values', () => {
	it.each([
		['checkbox', 'equals'],
		['text', 'exists'],
	] as const)('leaves %s %s empty until a value is chosen', (conditionType, operator) => {
		const onChange = vi.fn()
		const row = (value: boolean | undefined) => (
			<ConditionRow
				condition={{ field: 'member', operator, value }}
				operands={[{ name: 'member', label: 'Member', conditionType }]}
				onChange={onChange}
				onRemove={vi.fn()}
			/>
		)
		const { rerender } = render(row(undefined))
		const select = screen.getByDisplayValue('Select a value')
		expect(onChange).not.toHaveBeenCalled()
		fireEvent.change(select, { target: { value: 'true' } })
		expect(onChange).toHaveBeenCalledWith({ field: 'member', operator, value: true })
		rerender(row(true))
		expect(select).toHaveValue('true')
		rerender(row(false))
		expect(select).toHaveValue('false')
		rerender(row(undefined))
		expect(select).toHaveValue('')
	})
})
