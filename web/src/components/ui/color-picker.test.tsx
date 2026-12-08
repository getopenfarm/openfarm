import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useIsMobile } from '@/hooks/use-mobile';
import { ColorPicker } from './color-picker';
import { Dialog, DialogContent, DialogTitle } from './dialog';

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: vi.fn(() => false) }));

const presets = [
  { name: 'Red', hex: '#ef4444' },
  { name: 'Blue', hex: '#3b82f6' },
];

function Editor({
  submit = vi.fn(),
  inDialog = false,
}: {
  submit?: () => void;
  inDialog?: boolean;
}) {
  const [value, setValue] = useState('#ef4444');
  const [open, setOpen] = useState(false);
  const [valid, setValid] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(true);
  const content = (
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
        open={open}
        onOpenChange={setOpen}
        onValidityChange={setValid}
      />
      <button type="submit" disabled={!valid}>
        Save test color
      </button>
      <input aria-label="Other field" />
    </form>
  );
  return inDialog ? (
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
      <DialogContent
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => {
          if (open) {
            event.preventDefault();
            setOpen(false);
          }
        }}
      >
        <DialogTitle>Variant</DialogTitle>
        {content}
      </DialogContent>
    </Dialog>
  ) : (
    content
  );
}

beforeEach(() => vi.mocked(useIsMobile).mockReturnValue(false));

describe('ColorPicker', () => {
  it('dismisses the desktop popover before its containing dialog and leaves outside fields focusable', async () => {
    const user = userEvent.setup();
    render(<Editor inDialog />);
    await user.click(screen.getByRole('button', { name: 'Custom' }));
    expect(screen.getAllByRole('dialog')).toHaveLength(2);
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Variant' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Custom' }));
    await user.clear(screen.getByLabelText('Hex color'));
    await user.type(screen.getByLabelText('Hex color'), '#a1b2c3{Escape}');
    await user.click(
      screen.getByRole('button', { name: 'Edit custom color #a1b2c3' }),
    );
    await user.click(screen.getByLabelText('Other field'));
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Custom color editor' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText('Other field')).toHaveFocus();
  });

  it('keeps presets quick to select and reveals the custom editor only when requested', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    expect(screen.queryByLabelText('Hex color')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Blue' }));
    expect(screen.getByRole('button', { name: 'Blue' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByLabelText('Selected color #3b82f6')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Custom' }));
    expect(
      screen.getByRole('dialog', { name: 'Custom color editor' }),
    ).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole('slider', { name: 'Color' })).toHaveFocus(),
    );
    expect(screen.getByLabelText('Hex color')).toHaveValue('#3b82f6');
  });

  it('supports color adjustment with arrow keys and never submits the form from hex entry', async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    render(<Editor submit={submit} />);
    await user.click(screen.getByRole('button', { name: 'Custom' }));
    const hue = screen.getByRole('slider', { name: 'Hue' });
    hue.focus();
    // react-colorful reads the browser's legacy numeric key codes, which userEvent does not populate in jsdom.
    fireEvent.keyDown(hue, { key: 'ArrowRight', keyCode: 39, which: 39 });
    fireEvent.keyUp(hue, { key: 'ArrowRight', keyCode: 39, which: 39 });
    expect(screen.getByLabelText('Hex color')).not.toHaveValue('#ef4444');
    await user.clear(screen.getByLabelText('Hex color'));
    await user.type(screen.getByLabelText('Hex color'), 'A1B2C3{Enter}');
    expect(screen.getByLabelText('Hex color')).toHaveValue('#a1b2c3');
    expect(submit).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Custom' })).toHaveFocus(),
    );
    expect(
      screen.getByRole('button', { name: 'Edit custom color #a1b2c3' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('retains the last valid color and discards incomplete text when dismissed', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.click(screen.getByRole('button', { name: 'Custom' }));
    await user.clear(screen.getByLabelText('Hex color'));
    await user.type(screen.getByLabelText('Hex color'), '#123');
    expect(screen.getByLabelText('Hex color')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(
      screen.getByRole('button', { name: 'Save test color' }),
    ).toBeDisabled();
    await user.click(
      screen.getByRole('button', { name: 'Close custom color editor' }),
    );
    expect(
      screen.getByRole('button', { name: 'Save test color' }),
    ).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Custom' }));
    expect(screen.getByLabelText('Hex color')).toHaveValue('#ef4444');
  });

  it('reopens a custom swatch and selects a matching preset without duplicating it', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.click(screen.getByRole('button', { name: 'Custom' }));
    await user.clear(screen.getByLabelText('Hex color'));
    await user.type(screen.getByLabelText('Hex color'), '#a1b2c3{Escape}');
    const custom = screen.getByRole('button', {
      name: 'Edit custom color #a1b2c3',
    });
    await user.click(custom);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(custom).toHaveFocus());
    await user.click(custom);
    await user.clear(screen.getByLabelText('Hex color'));
    await user.type(screen.getByLabelText('Hex color'), '#ef4444{Escape}');
    expect(
      screen.queryByRole('button', { name: /Edit custom color/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Red' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Custom' })).toHaveFocus(),
    );
  });

  it('shows the editor inline on mobile and closes it before its containing dialog on Escape', async () => {
    vi.mocked(useIsMobile).mockReturnValue(true);
    const user = userEvent.setup();
    render(<Editor inDialog />);
    const trigger = screen.getByRole('button', { name: 'Custom' });
    await user.click(trigger);
    expect(
      screen.getByRole('group', { name: 'Custom color editor' }),
    ).toHaveFocus();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await user.click(screen.getByLabelText('Hex color'));
    await user.keyboard('{Escape}');
    expect(
      screen.queryByRole('group', { name: 'Custom color editor' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Variant' })).toBeVisible();
    expect(trigger).toHaveFocus();
  });
});
