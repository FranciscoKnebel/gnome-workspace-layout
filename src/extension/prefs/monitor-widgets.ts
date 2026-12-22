import Gtk from 'gi://Gtk';
import type { MonitorStatus } from '../../shared/status.js';

export function buildMonitorDropdown(
  monitors: MonitorStatus[],
  onChanged: (index: number) => void,
  isUpdating: () => boolean,
): any {
  const model = new Gtk.StringList({
    strings: monitors.map((monitor) => `Monitor ${monitor.index}`),
  });
  const dropdown = new Gtk.DropDown({
    model,
    valign: Gtk.Align.CENTER,
  });
  dropdown.connect('notify::selected', () => {
    if (isUpdating()) {
      return;
    }

    const monitor = monitors[dropdown.get_selected()];
    if (monitor !== undefined) {
      onChanged(monitor.index);
    }
  });
  return dropdown;
}

export function setMonitorSelection(
  dropdown: any,
  monitors: MonitorStatus[],
  monitorIndex: number | undefined,
): void {
  const position = monitors.findIndex(
    (monitor) => monitor.index === monitorIndex,
  );

  // Gtk.DropDown keeps the previous item when asked to clear its selection.
  // A placeholder lets users reassign a window even with just one monitor.
  const model = dropdown.get_model();
  const placeholder = monitors.length;
  if (position < 0) {
    if (model.get_n_items() === placeholder) {
      model.append('Choose a monitor');
    }
    dropdown.set_selected(placeholder);
    return;
  }
  dropdown.set_selected(position);
  if (model.get_n_items() > placeholder) {
    model.remove(placeholder);
  }
}
