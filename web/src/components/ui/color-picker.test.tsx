import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ColorPicker } from './color-picker';

const presets = [
  { name: 'Red', hex: '#ef4444' },
  { name: 'Blue', hex: '#3b82f6' },
];

function Editor({ submit = vi.fn() }: { submit?: () => void }) {
  const [value, setValue] = useState('#ef4444');
  const [valid, setValid] = useState(true);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <ColorPicker
        value={value}
        onChange={setValue}
        presets={presets}
        onValidityChange={setValid}
      />
      <button type="submit" disabled={!valid}>
        Save test color
      </button>
    </form>
  );
}

describe('ColorPicker', () => {
  it('shows hex entry with a native swatch in the same input and quick colors below', () => {
    render(<Editor />);
    const hex = screen.getByLabelText('Hex color');
    const native = screen.getByLabelText('Choose color');
    expect(hex).toHaveValue('#ef4444');
    expect(native).toHaveAttribute('type', 'color');
    expect(native.closest('[data-slot="input-group"]')).toBe(
      hex.closest('[data-slot="input-group"]'),
    );
    expect(
      within(screen.getByRole('group', { name: 'Quick colors' })).getAllByRole(
        'button',
      ),
    ).toHaveLength(2);
    expect(
      screen.queryByRole('button', { name: 'Custom' }),
    ).not.toBeInTheDocument();
  });

  it('updates the hex value and native swatch when a quick color is selected', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.click(screen.getByRole('button', { name: 'Blue' }));
    expect(screen.getByLabelText('Hex color')).toHaveValue('#3b82f6');
    expect(screen.getByLabelText('Choose color')).toHaveValue('#3b82f6');
    expect(screen.getByRole('button', { name: 'Blue' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Red' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('keeps the native control focusable and synchronizes its selection with hex entry', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    const native = screen.getByLabelText('Choose color');
    await user.click(screen.getByLabelText('Hex color'));
    await user.tab();
    expect(native).toHaveFocus();
    await user.click(native);
    expect(native).toHaveFocus();
    fireEvent.change(native, { target: { value: '#a1b2c3' } });
    expect(screen.getByLabelText('Hex color')).toHaveValue('#a1b2c3');
    expect(screen.getByRole('button', { name: 'Red' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('normalizes typed hex and never submits the form with Enter', async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    render(<Editor submit={submit} />);
    await user.clear(screen.getByLabelText('Hex color'));
    await user.type(screen.getByLabelText('Hex color'), ' A1B2C3 {Enter}');
    expect(screen.getByLabelText('Hex color')).toHaveValue('#a1b2c3');
    expect(screen.getByLabelText('Choose color')).toHaveValue('#a1b2c3');
    expect(submit).not.toHaveBeenCalled();
  });

  it('retains incomplete hex without replacing the last valid swatch and lets quick colors correct it', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.clear(screen.getByLabelText('Hex color'));
    await user.type(screen.getByLabelText('Hex color'), '#123');
    expect(screen.getByLabelText('Hex color')).toHaveValue('#123');
    expect(screen.getByLabelText('Hex color')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByLabelText('Choose color')).toHaveValue('#ef4444');
    expect(
      screen.getByRole('button', { name: 'Save test color' }),
    ).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Blue' }));
    expect(screen.getByLabelText('Hex color')).toHaveValue('#3b82f6');
    expect(
      screen.getByRole('button', { name: 'Save test color' }),
    ).toBeEnabled();
  });

  it('lets a native color selection correct invalid hex', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.clear(screen.getByLabelText('Hex color'));
    await user.type(screen.getByLabelText('Hex color'), 'invalid');
    fireEvent.change(screen.getByLabelText('Choose color'), {
      target: { value: '#112233' },
    });
    expect(screen.getByLabelText('Hex color')).toHaveValue('#112233');
    expect(
      screen.getByRole('button', { name: 'Save test color' }),
    ).toBeEnabled();
  });

  it('accepts opaque eight-digit hex from printer colors and stores RGB', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.clear(screen.getByLabelText('Hex color'));
    await user.type(screen.getByLabelText('Hex color'), '#808080FF');
    await user.tab();
    expect(screen.getByLabelText('Hex color')).toHaveValue('#808080');
    expect(screen.getByLabelText('Choose color')).toHaveValue('#808080');
    expect(
      screen.getByRole('button', { name: 'Save test color' }),
    ).toBeEnabled();
  });

  it('rejects translucent RGBA values rather than silently discarding transparency', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.clear(screen.getByLabelText('Hex color'));
    await user.type(screen.getByLabelText('Hex color'), '#80808080');
    expect(screen.getByLabelText('Hex color')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(
      screen.getByRole('button', { name: 'Save test color' }),
    ).toBeDisabled();
  });
});
