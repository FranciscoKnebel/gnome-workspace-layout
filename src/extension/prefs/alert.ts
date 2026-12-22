import Adw from 'gi://Adw';

// GNOME 45 ships libadwaita 1.4. Its alerts are transient windows.
export function createAlert(
  parent: any,
  options: { heading: string; body: string },
) {
  if (Adw.AlertDialog) {
    const dialog = new Adw.AlertDialog(options);
    return { dialog, present: () => dialog.present(parent) };
  }
  const dialog = new Adw.MessageDialog({
    ...options,
    transient_for: parent,
    modal: true,
  });
  return { dialog, present: () => dialog.present() };
}
