import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {coverStyle} from './util.js';
import {ControlsRow, ProgressRow} from './widgets.js';

const EDGE_MARGIN = 24;
const DESKTOP_ICONS_APP_ID = 'com.rastersoft.ding';

/**
 * A now-playing card pinned to the desktop: above the wallpaper and the
 * desktop icons, below every normal window. Drag it to move it.
 */
export const DesktopWidget = GObject.registerClass(
class DesktopWidget extends St.BoxLayout {
    _init(settings, tracker) {
        super._init({
            style_class: 'snp-desktop',
            reactive: true,
            visible: false,
        });

        this._settings = settings;
        this._tracker = tracker;
        this._grab = null;
        this._dragOffset = null;
        this._saving = false;

        this._coverIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            icon_size: 48,
            opacity: 140,
        });
        this._cover = new St.Bin({
            style_class: 'snp-desktop-cover',
            y_align: Clutter.ActorAlign.CENTER,
            child: this._coverIcon,
        });
        this.add_child(this._cover);

        const info = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'snp-desktop-info',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._titleLabel = new St.Label({style_class: 'snp-desktop-title'});
        this._artistLabel = new St.Label({style_class: 'snp-desktop-artist'});
        this._controls = new ControlsRow(tracker, 16);
        this._progress = new ProgressRow(tracker);
        info.add_child(this._titleLabel);
        info.add_child(this._artistLabel);
        info.add_child(this._controls.actor);
        info.add_child(this._progress.actor);
        this.add_child(info);

        // Dragging the card (anywhere but the buttons and the slider) moves it.
        this._pan = new Clutter.PanGesture();
        this._pan.connect('recognize', () => this._onDragBegin());
        this._pan.connect('pan-update', () => this._onDragUpdate());
        this._pan.connect('end', () => this._onDragEnd(true));
        this._pan.connect('cancel', () => this._onDragEnd(false));
        this.add_action(this._pan);

        global.window_group.add_child(this);

        this._trackerIds = [
            tracker.connect('changed', () => this._sync()),
            tracker.connect('cover-changed', () => this._syncCover()),
        ];
        this._settingsIds = [
            'changed::desktop-widget-x',
            'changed::desktop-widget-y',
        ].map(signal => settings.connect(signal, () => this._place()));
        this._displayIds = [
            global.display.connect('restacked', () => this._restack()),
            global.display.connect('workareas-changed', () => this._place()),
        ];
        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => this._place());
        this.connect('destroy', () => this._cleanup());

        this._progress.start();
        this._sync();
        this._restack();
    }

    _sync() {
        const player = this._tracker.player;
        if (!player) {
            this.hide();
            return;
        }

        const {title, artist} = player.metadata;
        this._titleLabel.text = title || (player.isSpotify ? 'Spotify' : '알 수 없는 곡');
        this._artistLabel.text = artist;
        this._artistLabel.visible = artist.length > 0;
        this._controls.sync();
        this._progress.sync();
        this._syncCover();

        if (!this.visible) {
            this.show();
            this._place();
        }
    }

    _syncCover() {
        const file = this._tracker.player ? this._tracker.coverFile : null;
        this._cover.style = coverStyle(file);
        this._coverIcon.visible = !file;
    }

    // ---- Stacking -----------------------------------------------------

    /**
     * Mutter pushes its window actors to the bottom of the window group
     * whenever the stacking changes, which would leave this card on top of
     * every window. Put it back right above the desktop.
     */
    _restack() {
        const group = global.window_group;
        let anchor = Main.layoutManager._backgroundGroup;
        // Walk the group itself rather than global.get_window_actors(): the
        // desktop icons extension hides its window from that list.
        for (const actor of group.get_children()) {
            if (actor instanceof Meta.WindowActor && this._isDesktopWindow(actor.meta_window))
                anchor = actor;
        }
        if (anchor?.get_parent() === group)
            group.set_child_above_sibling(this, anchor);
        else
            group.set_child_below_sibling(this, null);
    }

    _isDesktopWindow(window) {
        return window.get_window_type() === Meta.WindowType.DESKTOP ||
            window.get_gtk_application_id() === DESKTOP_ICONS_APP_ID;
    }

    // ---- Position -----------------------------------------------------

    _workArea() {
        const monitor = Main.layoutManager.primaryMonitor;
        return monitor ? Main.layoutManager.getWorkAreaForMonitor(monitor.index) : null;
    }

    /** Applies the saved position, or the default top-right corner. */
    _place() {
        const area = this._workArea();
        const monitor = Main.layoutManager.primaryMonitor;
        if (!area || !monitor || this._grab || this._saving)
            return;

        const [, , width] = this.get_preferred_size();
        const savedX = this._settings.get_int('desktop-widget-x');
        const savedY = this._settings.get_int('desktop-widget-y');
        if (savedX < 0 || savedY < 0) {
            this._moveTo(
                area.x + area.width - width - EDGE_MARGIN,
                area.y + EDGE_MARGIN);
        } else {
            this._moveTo(monitor.x + savedX, monitor.y + savedY);
        }
    }

    /** Moves the card, keeping it inside the primary monitor's work area. */
    _moveTo(x, y) {
        const area = this._workArea();
        if (!area)
            return;
        const [, , width, height] = this.get_preferred_size();
        const maxX = Math.max(area.x, area.x + area.width - width);
        const maxY = Math.max(area.y, area.y + area.height - height);
        this.set_position(
            Math.round(Math.min(Math.max(x, area.x), maxX)),
            Math.round(Math.min(Math.max(y, area.y), maxY)));
    }

    // ---- Dragging -----------------------------------------------------

    _onDragBegin() {
        const begin = this._pan.get_begin_centroid();
        this._dragOffset = [begin.x - this.x, begin.y - this.y];
        this._grab = global.stage.grab(this);
        this.add_style_pseudo_class('active');
        this._onDragUpdate();
    }

    _onDragUpdate() {
        if (!this._dragOffset)
            return;
        const point = this._pan.get_centroid();
        this._moveTo(point.x - this._dragOffset[0], point.y - this._dragOffset[1]);
    }

    _onDragEnd(save) {
        if (!this._dragOffset)
            return;
        this._dragOffset = null;
        this._grab?.dismiss();
        this._grab = null;
        this.remove_style_pseudo_class('active');

        const monitor = Main.layoutManager.primaryMonitor;
        if (save && monitor) {
            // Read both before writing: each write re-runs _place().
            const x = Math.max(0, this.x - monitor.x);
            const y = Math.max(0, this.y - monitor.y);
            this._saving = true;
            this._settings.set_int('desktop-widget-x', x);
            this._settings.set_int('desktop-widget-y', y);
            this._saving = false;
        } else {
            this._place();
        }
    }

    _cleanup() {
        this._progress.stop();
        this._grab?.dismiss();
        this._grab = null;
        this._dragOffset = null;

        for (const id of this._trackerIds)
            this._tracker.disconnect(id);
        this._trackerIds = [];
        for (const id of this._settingsIds)
            this._settings.disconnect(id);
        this._settingsIds = [];
        for (const id of this._displayIds)
            global.display.disconnect(id);
        this._displayIds = [];
        Main.layoutManager.disconnect(this._monitorsId);
        this._monitorsId = 0;
    }
});
