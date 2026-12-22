import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import { itemPage, ITEMS_PER_PAGE } from '../../shared/item-page.js';

// Let the owner commit pending fields before advancing the page.
export class ItemPager {
  private readonly row = new Adw.ActionRow({ visible: false });
  private readonly previous = new Gtk.Button({
    label: 'Previous',
    valign: Gtk.Align.CENTER,
  });
  private readonly next = new Gtk.Button({
    label: 'Next',
    valign: Gtk.Align.CENTER,
  });
  private first = 0;

  constructor(group: any, navigate: (index: number) => void) {
    this.previous.connect('clicked', () =>
      navigate(this.first - ITEMS_PER_PAGE),
    );
    this.next.connect('clicked', () => navigate(this.first + ITEMS_PER_PAGE));
    this.row.add_suffix(this.previous);
    this.row.add_suffix(this.next);
    group.add(this.row);
  }

  show<T>(items: readonly T[], index = this.first) {
    const page = itemPage(items, index);
    this.first = page.first;
    this.row.visible = page.count > 1;
    this.row.set_title(`Page ${page.number} of ${page.count}`);
    this.previous.set_sensitive(page.number > 1);
    this.next.set_sensitive(page.number < page.count);
    return page;
  }
}
