import { describe, expect, it, vi } from 'vitest';

const { Adw } = vi.hoisted(() => ({ Adw: {} }));
vi.mock('gi://Adw', () => ({ default: Adw }));
const { createAlert } = await import('../src/extension/prefs/alert.js');

class Dialog {
  present = vi.fn();
  constructor(options) {
    this.options = options;
  }
}

describe('preferences alerts', () => {
  const parent = {};
  const options = { heading: 'Confirm', body: 'Save?' };

  it('makes a transient modal window on libadwaita 1.4', () => {
    Adw.AlertDialog = undefined;
    Adw.MessageDialog = Dialog;
    const { dialog, present } = createAlert(parent, options);
    expect(dialog.options).toEqual({
      ...options,
      transient_for: parent,
      modal: true,
    });
    present();
    expect(dialog.present).toHaveBeenCalledWith();
  });

  it('presents a modern alert inside its parent', () => {
    Adw.AlertDialog = Dialog;
    const { dialog, present } = createAlert(parent, options);
    expect(dialog.options).toEqual(options);
    present();
    expect(dialog.present).toHaveBeenCalledWith(parent);
  });
});
