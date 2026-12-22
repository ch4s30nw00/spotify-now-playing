import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {DesktopWidget} from './desktopWidget.js';
import {NowPlayingIndicator} from './indicator.js';
import {PlayerTracker} from './mpris.js';

export default class SpotifyNowPlayingExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._tracker = new PlayerTracker(this._settings,
            GLib.build_filenamev([GLib.get_user_cache_dir(), this.uuid]));

        this._settingsIds = [
            this._settings.connect('changed::panel-position',
                () => this._addIndicator()),
            this._settings.connect('changed::show-desktop-widget',
                () => this._syncDesktopWidget()),
        ];
        this._addIndicator();
        this._syncDesktopWidget();
    }

    disable() {
        for (const id of this._settingsIds)
            this._settings.disconnect(id);
        this._settingsIds = [];

        this._indicator?.destroy();
        this._indicator = null;
        this._desktopWidget?.destroy();
        this._desktopWidget = null;
        this._tracker.destroy();
        this._tracker = null;
        this._settings = null;
    }

    _addIndicator() {
        this._indicator?.destroy();
        this._indicator = new NowPlayingIndicator(this, this._settings, this._tracker);

        const box = this._settings.get_string('panel-position');
        // Left: after the workspace indicator. Center: after the clock.
        // Right: before the system indicators.
        const index = {left: -1, center: 1, right: 0}[box] ?? -1;
        Main.panel.addToStatusArea(this.uuid, this._indicator, index, box);
    }

    _syncDesktopWidget() {
        const wanted = this._settings.get_boolean('show-desktop-widget');
        if (wanted && !this._desktopWidget) {
            this._desktopWidget = new DesktopWidget(this._settings, this._tracker);
        } else if (!wanted && this._desktopWidget) {
            this._desktopWidget.destroy();
            this._desktopWidget = null;
        }
    }
}
