import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../../test/render';
import { LanguageSelect } from './LanguageSelect';

const input = () => screen.getByRole('combobox', { name: 'Language' });

describe('LanguageSelect', () => {
  it('[REQ-channel-037.S2] filters the list and reports the picked language', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithProviders(<LanguageSelect label="Language" value="English" onChange={onChange} />);
    await user.click(input());
    await user.clear(input());
    await user.type(input(), 'viet');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Vietnamese',
    ]);
    await user.click(screen.getByRole('option', { name: 'Vietnamese' }));
    expect(onChange.mock.calls[0]?.[0]).toBe('Vietnamese');
  });

  it('[REQ-channel-037.S2] never keeps free text and restores the chosen language', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithProviders(<LanguageSelect label="Language" value="English" onChange={onChange} />);
    await user.click(input());
    await user.clear(input());
    await user.type(input(), 'Klingon');
    expect(screen.getByText('No matching language')).toBeInTheDocument();
    await user.tab();
    expect(input()).toHaveValue('English');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('[REQ-channel-032.S1] keeps a stored language that is not on the list', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LanguageSelect label="Language" value="Latin" onChange={vi.fn()} />);
    expect(input()).toHaveValue('Latin');
    await user.click(input());
    expect(screen.getByRole('option', { name: 'Latin' })).toBeInTheDocument();
  });
});
