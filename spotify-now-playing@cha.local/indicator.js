import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {coverStyle, openSpotify} from './util.js';
import {ControlsRow, ProgressRow} from './widgets.js';

/** Top bar button showing the current track, with a popup player. */
export const NowPlayingIndicator = GObject.registerClass(
class NowPlayingIndicator extends PanelMenu.Button {
    _init(extension, settings, tracker) {
        super._init(0.5, 'Spotify Now Playing');

        this._extension = extension;
        this._settings = settings;
        this._tracker = tracker;

        this._buildPanel();
        this._buildMenu();

        this._settingsIds = [
            'changed::spotify-only',
            'changed::max-label-width',
            'changed::show-panel-cover',
        ].map(signal => settings.connect(signal, () => this._sync()));
        this._trackerIds = [
            tracker.connect('changed', () => this._sync()),
            tracker.connect('cover-changed', () => this._syncCover()),
        ];
        this.menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this._progress.start();
            else
                this._progress.stop();
        });
        this.connect('destroy', () => this._cleanup());

        this._sync();
    }

    _buildPanel() {
        const box = new St.BoxLayout({style_class: 'panel-status-indicators-box snp-panel-box'});
        this._panelIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            style_class: 'system-status-icon',
        });
        this._panelCover = new St.Widget({
            style_class: 'snp-panel-cover',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._panelLabel = new St.Label({
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        box.add_child(this._panelIcon);
        box.add_child(this._panelCover);
        box.add_child(this._panelLabel);
        this.add_child(box);
    }

    _buildMenu() {
        // Not `reactive: false`: St would paint the whole item as insensitive.
        const item = new PopupMenu.PopupBaseMenuItem({
            activate: false,
            hover: false,
            can_focus: false,
        });
        const content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'snp-content',
            x_expand: true,
        });
        item.add_child(content);
        this.menu.addMenuItem(item);

        // Shown when there is nothing to display.
        this._emptyLabel = new St.Label({
            style_class: 'snp-empty',
            x_align: Clutter.ActorAlign.CENTER,
        });
        content.add_child(this._emptyLabel);

        // Shown while a player is available.
        this._playerBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'snp-content',
            x_expand: true,
        });
        content.add_child(this._playerBox);

        this._coverIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            icon_size: 72,
            opacity: 120,
        });
        this._cover = new St.Bin({
            style_class: 'snp-cover',
            x_align: Clutter.ActorAlign.CENTER,
            child: this._coverIcon,
        });
        this._playerBox.add_child(this._cover);

        const text = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'snp-text',
            x_expand: true,
        });
        this._titleLabel = new St.Label({style_class: 'snp-title'});
        this._artistLabel = new St.Label({style_class: 'snp-artist'});
        this._albumLabel = new St.Label({style_class: 'snp-album', opacity: 160});
        text.add_child(this._titleLabel);
        text.add_child(this._artistLabel);
        text.add_child(this._albumLabel);
        this._playerBox.add_child(text);

        this._progress = new ProgressRow(this._tracker);
        this._playerBox.add_child(this._progress.actor);

        this._controls = new ControlsRow(this._tracker, 20);
        this._playerBox.add_child(this._controls.actor);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('Spotify 열기', () => openSpotify());
        this.menu.addAction('설정', () => this._extension.openPreferences());
    }

    _sync() {
        const player = this._tracker.player;

        if (!player) {
            this._panelIcon.icon_name = 'audio-x-generic-symbolic';
            this._panelIcon.opacity = 130;
            this._panelLabel.hide();
            this._playerBox.hide();
            this._emptyLabel.text = this._settings.get_boolean('spotify-only')
                ? 'Spotify가 실행 중이 아닙니다'
                : '재생 중인 플레이어가 없습니다';
            this._emptyLabel.show();
            this._syncCover();
            return;
        }

        const {title, artist, album} = player.metadata;
        const playing = player.status === 'Playing';

        this._panelIcon.icon_name = playing
            ? 'audio-x-generic-symbolic'
            : 'media-playback-pause-symbolic';
        this._panelIcon.opacity = 255;
        this._panelCover.opacity = playing ? 255 : 130;
        this._panelLabel.text = [artist, title].filter(s => s).join(' — ');
        this._panelLabel.style = `max-width: ${this._settings.get_int('max-label-width')}px;`;
        this._panelLabel.opacity = playing ? 255 : 150;
        this._panelLabel.visible = this._panelLabel.text.length > 0;

        this._emptyLabel.hide();
        this._playerBox.show();
        this._titleLabel.text = title || (player.isSpotify ? 'Spotify' : '알 수 없는 곡');
        this._artistLabel.text = artist;
        this._artistLabel.visible = artist.length > 0;
        this._albumLabel.text = album;
        this._albumLabel.visible = album.length > 0;

        this._controls.sync();
        this._progress.sync();
        this._syncCover();
    }

    _syncCover() {
        const file = this._tracker.player ? this._tracker.coverFile : null;
        const style = coverStyle(file);

        this._cover.style = style;
        this._coverIcon.visible = !file;

        // In the top bar the cover replaces the note icon when there is one.
        const inPanel = file !== null && this._settings.get_boolean('show-panel-cover');
        this._panelCover.style = inPanel ? style : null;
        this._panelCover.visible = inPanel;
        this._panelIcon.visible = !inPanel;
    }

    _cleanup() {
        this._progress.stop();
        for (const id of this._settingsIds)
            this._settings.disconnect(id);
        this._settingsIds = [];
        for (const id of this._trackerIds)
            this._tracker.disconnect(id);
        this._trackerIds = [];
    }
});
