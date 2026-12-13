import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import layoutStyles from '../PageContainerContent/PageContainerContent.module.css';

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

  it('highlights the input and the button while the input has focus', () => {
    const { input, button } = setup();
    expect(input.className).not.toContain(layoutStyles.pageContainerContent__input_focused);

    fireEvent.focus(input);
    expect(input.className).toContain(layoutStyles.pageContainerContent__input_focused);
    expect(button.className).toContain(layoutStyles.pageContainerContent__searchIcon_focused);

    fireEvent.blur(input);
    expect(input.className).not.toContain(layoutStyles.pageContainerContent__input_focused);
    expect(button.className).not.toContain(layoutStyles.pageContainerContent__searchIcon_focused);
  });

  it('highlights the button while the mouse is over it', () => {
    const { button } = setup();

    fireEvent.mouseEnter(button);
    expect(button.className).toContain(layoutStyles.pageContainerContent__searchIcon_hover);

    fireEvent.mouseLeave(button);
    expect(button.className).not.toContain(layoutStyles.pageContainerContent__searchIcon_hover);
  });

  it('ignores clicks while busy', () => {
    const { button, onSearch } = setup(true);

    fireEvent.click(button);

    expect(onSearch).not.toHaveBeenCalled();
  });
});
