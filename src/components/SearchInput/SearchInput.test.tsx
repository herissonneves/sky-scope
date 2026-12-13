import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SearchInput } from './SearchInput.js';

afterEach(() => {
  cleanup();
});

function setup(disabled = false) {
  const onChange = vi.fn();
  const onSearch = vi.fn();
  render(
    <SearchInput value="Recife" onChange={onChange} onSearch={onSearch} disabled={disabled} />,
  );
  return {
    onChange,
    onSearch,
    input: screen.getByPlaceholderText<HTMLInputElement>('Digite o nome da cidade...'),
    button: screen.getByRole<HTMLButtonElement>('button', { name: 'Pesquisar cidade' }),
  };
}

describe('SearchInput', () => {
  it('reports typed text', () => {
    const { input, onChange } = setup();

    fireEvent.change(input, { target: { value: 'Olinda' } });

    expect(onChange).toHaveBeenCalledWith('Olinda');
  });

  it('searches on Enter but not on other keys', () => {
    const { input, onSearch } = setup();

    fireEvent.keyDown(input, { key: 'a' });
    expect(onSearch).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it('searches when the button is clicked', () => {
    const { button, onSearch } = setup();

    fireEvent.click(button);

    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it('disables the input and button while busy', () => {
    const { input, button } = setup(true);

    expect(input.disabled).toBe(true);
    expect(button.disabled).toBe(true);
  });
});
