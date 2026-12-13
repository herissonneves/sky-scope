import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SearchInput } from './SearchInput.js';

afterEach(() => {
  cleanup();
});

function setup(busy?: boolean) {
  const onChange = vi.fn();
  const onSearch = vi.fn();
  render(<SearchInput value="Recife" onChange={onChange} onSearch={onSearch} busy={busy} />);
  return {
    onChange,
    onSearch,
    form: screen.getByRole('search'),
    input: screen.getByRole<HTMLInputElement>('textbox', { name: 'Nome da cidade' }),
    button: screen.getByRole<HTMLButtonElement>('button', { name: 'Pesquisar cidade' }),
  };
}

describe('SearchInput', () => {
  it('is a search landmark with a labelled field', () => {
    const { input } = setup();

    expect(input.placeholder).toBe('Digite o nome da cidade...');
    expect(input.id).not.toBe('');
  });

  it('reports typed text', () => {
    const { input, onChange } = setup();

    fireEvent.change(input, { target: { value: 'Olinda' } });

    expect(onChange).toHaveBeenCalledWith('Olinda');
  });

  it('searches when the form is submitted (Enter in the field)', () => {
    const { form, onSearch } = setup();

    fireEvent.submit(form);

    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it('searches when the button is clicked', () => {
    const { button, onSearch } = setup();

    fireEvent.click(button);

    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it('is not busy by default', () => {
    const { form, button } = setup();

    expect(form.getAttribute('aria-busy')).toBe('false');
    expect(button.getAttribute('aria-disabled')).toBe('false');
  });

  it('keeps the field and button focusable while busy, but marks them busy', () => {
    const { form, input, button } = setup(true);

    expect(input.disabled).toBe(false);
    expect(button.disabled).toBe(false);
    expect(form.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-disabled')).toBe('true');
  });

  it('ignores submits and clicks while busy', () => {
    const { form, button, onSearch } = setup(true);

    fireEvent.submit(form);
    fireEvent.click(button);

    expect(onSearch).not.toHaveBeenCalled();
  });

  it('hides the icon from screen readers', () => {
    const { button } = setup();

    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});
