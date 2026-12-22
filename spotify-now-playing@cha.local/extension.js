import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const MPRIS_PATH = '/org/mpris/MediaPlayer2';
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';
const SPOTIFY_APP_IDS = [
    'spotify_spotify.desktop',      // snap
    'com.spotify.Client.desktop',   // flatpak
    'spotify.desktop',              // deb
];

function isCancelled(error) {
    return error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) ?? false;
}

function formatTime(microseconds) {
    const total = Math.max(0, Math.floor(microseconds / 1e6));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = String(total % 60).padStart(2, '0');
    if (hours > 0)
        return `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`;
    return `${minutes}:${seconds}`;
}

/** One MPRIS player on the session bus (Spotify, a browser, ...). */
class MprisPlayer {
    constructor(busName, onChanged) {
        this.busName = busName;
        this.isSpotify = busName.slice(MPRIS_PREFIX.length).toLowerCase().startsWith('spotify');
        this._onChanged = onChanged;
        this._cancellable = new Gio.Cancellable();
        this._proxy = null;
        this._signalIds = [];

        Gio.DBusProxy.new_for_bus(
            Gio.BusType.SESSION,
            Gio.DBusProxyFlags.DO_NOT_AUTO_START,
            null,
            busName, MPRIS_PATH, PLAYER_IFACE,
            this._cancellable,
            (_source, result) => {
                try {
                    this._proxy = Gio.DBusProxy.new_for_bus_finish(result);
                } catch (e) {
                    if (!isCancelled(e))
                        console.warn(`[spotify-now-playing] ${busName}: ${e.message}`);
                    return;
                }
                this._signalIds = [
                    this._proxy.connect('g-properties-changed', () => this._onChanged()),
                    this._proxy.connect('g-signal', (_proxy, _sender, signalName) => {
                        if (signalName === 'Seeked')
                            this._onChanged();
                    }),
                ];
                this._onChanged();
            });
    }

    get ready() {
        return this._proxy !== null;
    }

    _prop(name) {
        return this._proxy?.get_cached_property(name)?.recursiveUnpack() ?? null;
    }

    get status() {
        return this._prop('PlaybackStatus') ?? 'Stopped';
    }

    get canGoNext() {
        return this._prop('CanGoNext') ?? true;
    }

    get canGoPrevious() {
        return this._prop('CanGoPrevious') ?? true;
    }

    get canSeek() {
        return this._prop('CanSeek') ?? false;
    }

    get metadata() {
        const raw = this._prop('Metadata') ?? {};
        const artist = raw['xesam:artist'];
        return {
            title: String(raw['xesam:title'] ?? ''),
            artist: Array.isArray(artist) ? artist.join(', ') : String(artist ?? ''),
            album: String(raw['xesam:album'] ?? ''),
            artUrl: String(raw['mpris:artUrl'] ?? ''),
            length: Number(raw['mpris:length'] ?? 0),
            trackId: String(raw['mpris:trackid'] ?? ''),
        };
    }

    call(method, params = null) {
        this._proxy?.call(method, params, Gio.DBusCallFlags.NONE, -1, null, null);
    }

    /** Position is never announced via PropertiesChanged, so ask for it. */
    getPosition(callback) {
        if (!this._proxy)
            return;
        this._proxy.get_connection().call(
            this.busName, MPRIS_PATH,
            'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', [PLAYER_IFACE, 'Position']),
            new GLib.VariantType('(v)'),
            Gio.DBusCallFlags.NONE, 1000, this._cancellable,
            (connection, result) => {
                try {
                    const [position] = connection.call_finish(result).recursiveUnpack();
                    callback(Number(position));
                } catch {
                    // Player went away or does not report a position.
                }
            });
    }

    seekTo(microseconds) {
        const {trackId} = this.metadata;
        const target = Math.round(microseconds);
        if (GLib.Variant.is_object_path(trackId)) {
            this.call('SetPosition', new GLib.Variant('(ox)', [trackId, target]));
        } else {
            // Some players hand out track ids that are not object paths.
            this.getPosition(position =>
                this.call('Seek', new GLib.Variant('(x)', [target - position])));
        }
    }

    destroy() {
        this._cancellable.cancel();
        for (const id of this._signalIds)
            this._proxy.disconnect(id);
        this._signalIds = [];
        this._proxy = null;
    }
}

const NowPlayingIndicator = GObject.registerClass(
class NowPlayingIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'Spotify Now Playing');

        this._extension = extension;
        this._settings = extension.getSettings();
        this._cancellable = new Gio.Cancellable();
        this._players = new Map();
        this._player = null;
        this._trackLength = 0;
        this._dragging = false;
        this._tickId = 0;
        this._coverUrl = '';
        this._coverCancellable = null;
        this._cachedCover = null;
        this._cacheDir = GLib.build_filenamev([GLib.get_user_cache_dir(), extension.uuid]);

        this._buildPanel();
        this._buildMenu();

        this._settingsIds = [
            this._settings.connect('changed::spotify-only', () => this._pickPlayer()),
            this._settings.connect('changed::max-label-width', () => this._sync()),
        ];
        this.menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this._startTicking();
            else
                this._stopTicking();
        });
        this.connect('destroy', () => this._cleanup());

        this._watchBus();
        this._sync();
    }

    // ---- UI -----------------------------------------------------------

    _buildPanel() {
        const box = new St.BoxLayout({style_class: 'panel-status-indicators-box snp-panel-box'});
        this._panelIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            style_class: 'system-status-icon',
        });
        this._panelLabel = new St.Label({
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        box.add_child(this._panelIcon);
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

        this._progressBox = new St.BoxLayout({style_class: 'snp-progress', x_expand: true});
        this._elapsedLabel = new St.Label({
            style_class: 'snp-time',
            text: '0:00',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._lengthLabel = new St.Label({
            style_class: 'snp-time',
            text: '0:00',
            y_align: Clutter.ActorAlign.CENTER,
            x_align: Clutter.ActorAlign.END,
        });
        this._slider = new Slider(0);
        this._slider.x_expand = true;
        this._slider.connect('drag-begin', () => {
            this._dragging = true;
        });
        this._slider.connect('drag-end', () => {
            this._dragging = false;
            if (this._player && this._trackLength > 0)
                this._player.seekTo(this._slider.value * this._trackLength);
        });
        this._slider.connect('notify::value', () => {
            if (this._dragging)
                this._elapsedLabel.text = formatTime(this._slider.value * this._trackLength);
        });
        this._progressBox.add_child(this._elapsedLabel);
        this._progressBox.add_child(this._slider);
        this._progressBox.add_child(this._lengthLabel);
        this._playerBox.add_child(this._progressBox);

        const controls = new St.BoxLayout({
            style_class: 'snp-controls',
            x_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        this._prevButton = this._makeControl('media-skip-backward-symbolic', '이전 곡', 'Previous');
        this._playButton = this._makeControl('media-playback-start-symbolic', '재생/일시정지', 'PlayPause');
        this._playButton.add_style_class_name('snp-control-main');
        this._nextButton = this._makeControl('media-skip-forward-symbolic', '다음 곡', 'Next');
        controls.add_child(this._prevButton);
        controls.add_child(this._playButton);
        controls.add_child(this._nextButton);
        this._playerBox.add_child(controls);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('Spotify 열기', () => this._openSpotify());
        this.menu.addAction('설정', () => this._extension.openPreferences());
    }

    _makeControl(iconName, accessibleName, method) {
        const button = new St.Button({
            style_class: 'snp-control',
            can_focus: true,
            accessible_name: accessibleName,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: iconName, icon_size: 20}),
        });
        button.connect('clicked', () => this._player?.call(method));
        return button;
    }

    _openSpotify() {
        const appSystem = Shell.AppSystem.get_default();
        const app = SPOTIFY_APP_IDS.map(id => appSystem.lookup_app(id)).find(a => a);
        if (app)
            app.activate();
        else
            Main.notify('Spotify Now Playing', 'Spotify 앱을 찾을 수 없습니다.');
    }

    // ---- MPRIS --------------------------------------------------------

    _watchBus() {
        const bus = Gio.DBus.session;

        this._nameWatchId = bus.signal_subscribe(
            'org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
            '/org/freedesktop/DBus', MPRIS_PREFIX.slice(0, -1),
            Gio.DBusSignalFlags.MATCH_ARG0_NAMESPACE,
            (_connection, _sender, _path, _iface, _signal, params) => {
                const [name, oldOwner, newOwner] = params.deepUnpack();
                if (!name.startsWith(MPRIS_PREFIX))
                    return;
                if (oldOwner)
                    this._removePlayer(name);
                if (newOwner)
                    this._addPlayer(name);
            });

        bus.call(
            'org.freedesktop.DBus', '/org/freedesktop/DBus',
            'org.freedesktop.DBus', 'ListNames',
            null, new GLib.VariantType('(as)'),
            Gio.DBusCallFlags.NONE, -1, this._cancellable,
            (connection, result) => {
                try {
                    const [names] = connection.call_finish(result).deepUnpack();
                    for (const name of names) {
                        if (name.startsWith(MPRIS_PREFIX))
                            this._addPlayer(name);
                    }
                } catch (e) {
                    if (!isCancelled(e))
                        console.warn(`[spotify-now-playing] ListNames: ${e.message}`);
                }
            });
    }

    _addPlayer(busName) {
        if (this._players.has(busName))
            return;
        this._players.set(busName, new MprisPlayer(busName, () => this._pickPlayer()));
    }

    _removePlayer(busName) {
        const player = this._players.get(busName);
        if (!player)
            return;
        this._players.delete(busName);
        player.destroy();
        this._pickPlayer();
    }

    _pickPlayer() {
        const spotifyOnly = this._settings.get_boolean('spotify-only');
        let best = null;
        let bestScore = -1;
        for (const player of this._players.values()) {
            if (!player.ready || (spotifyOnly && !player.isSpotify))
                continue;
            const score = (player.status === 'Playing' ? 2 : 0) + (player.isSpotify ? 1 : 0);
            if (score > bestScore) {
                best = player;
                bestScore = score;
            }
        }
        this._player = best;
        this._sync();
    }

    // ---- State → UI ---------------------------------------------------

    _sync() {
        const player = this._player;

        if (!player) {
            this._panelIcon.icon_name = 'audio-x-generic-symbolic';
            this._panelIcon.opacity = 130;
            this._panelLabel.hide();
            this._playerBox.hide();
            this._emptyLabel.text = this._settings.get_boolean('spotify-only')
                ? 'Spotify가 실행 중이 아닙니다'
                : '재생 중인 플레이어가 없습니다';
            this._emptyLabel.show();
            this._trackLength = 0;
            this._setCover('');
            return;
        }

        const {title, artist, album, artUrl, length} = player.metadata;
        const playing = player.status === 'Playing';

        this._panelIcon.icon_name = playing
            ? 'audio-x-generic-symbolic'
            : 'media-playback-pause-symbolic';
        this._panelIcon.opacity = 255;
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

        this._playButton.child.icon_name = playing
            ? 'media-playback-pause-symbolic'
            : 'media-playback-start-symbolic';
        this._prevButton.reactive = player.canGoPrevious;
        this._prevButton.opacity = player.canGoPrevious ? 255 : 90;
        this._nextButton.reactive = player.canGoNext;
        this._nextButton.opacity = player.canGoNext ? 255 : 90;

        this._trackLength = length;
        this._lengthLabel.text = formatTime(length);
        this._progressBox.visible = length > 0;
        this._slider.reactive = player.canSeek;

        this._setCover(artUrl);
        if (this.menu.isOpen)
            this._updatePosition();
    }

    _startTicking() {
        this._stopTicking();
        this._updatePosition();
        this._tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            this._updatePosition();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTicking() {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
    }

    _updatePosition() {
        const player = this._player;
        if (!player || this._trackLength <= 0)
            return;
        player.getPosition(position => {
            if (player !== this._player || this._dragging || this._trackLength <= 0)
                return;
            this._slider.value = Math.min(1, Math.max(0, position / this._trackLength));
            this._elapsedLabel.text = formatTime(position);
        });
    }

    // ---- Cover art ----------------------------------------------------

    _setCover(url) {
        if (url === this._coverUrl)
            return;
        this._coverUrl = url;
        this._coverCancellable?.cancel();
        this._coverCancellable = null;

        if (!url) {
            this._showCover(null, false);
            return;
        }

        const source = Gio.File.new_for_uri(url);
        if (source.is_native()) {
            this._showCover(source, false);
            return;
        }

        // St can only paint local files, so fetch remote art (Spotify hands
        // out https URLs) into the cache directory first.
        const cancellable = new Gio.Cancellable();
        this._coverCancellable = cancellable;
        const name = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA1, url, -1);
        const target = Gio.File.new_for_path(GLib.build_filenamev([this._cacheDir, name]));

        source.load_contents_async(cancellable, (_file, result) => {
            let contents;
            try {
                [, contents] = source.load_contents_finish(result);
            } catch (e) {
                if (!isCancelled(e))
                    this._showCover(null, false);
                return;
            }
            GLib.mkdir_with_parents(this._cacheDir, 0o700);
            target.replace_contents_bytes_async(
                new GLib.Bytes(contents), null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, cancellable,
                (_target, writeResult) => {
                    try {
                        target.replace_contents_finish(writeResult);
                    } catch (e) {
                        if (!isCancelled(e))
                            this._showCover(null, false);
                        return;
                    }
                    this._showCover(target, true);
                });
        });
    }

    _showCover(file, cached) {
        const previous = this._cachedCover;
        this._cachedCover = cached ? file : null;
        if (previous && !(cached && previous.equal(file)))
            previous.delete_async(GLib.PRIORITY_DEFAULT, null, null);

        this._cover.style = file ? `background-image: url("${file.get_uri()}");` : null;
        this._coverIcon.visible = !file;
    }

    // ---- Teardown -----------------------------------------------------

    _cleanup() {
        this._stopTicking();
        this._cancellable.cancel();
        this._coverCancellable?.cancel();
        this._coverCancellable = null;
        this._cachedCover?.delete_async(GLib.PRIORITY_DEFAULT, null, null);
        this._cachedCover = null;

        if (this._nameWatchId) {
            Gio.DBus.session.signal_unsubscribe(this._nameWatchId);
            this._nameWatchId = 0;
        }
        for (const id of this._settingsIds)
            this._settings.disconnect(id);
        this._settingsIds = [];

        for (const player of this._players.values())
            player.destroy();
        this._players.clear();
        this._player = null;
        this._settings = null;
    }
});

export default class SpotifyNowPlayingExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._positionId = this._settings.connect('changed::panel-position',
            () => this._addIndicator());
        this._addIndicator();
    }

    disable() {
        this._settings.disconnect(this._positionId);
        this._positionId = 0;
        this._settings = null;
        this._indicator?.destroy();
        this._indicator = null;
    }

    _addIndicator() {
        this._indicator?.destroy();
        this._indicator = new NowPlayingIndicator(this);

        const box = this._settings.get_string('panel-position');
        // Left: after the workspace indicator. Center: after the clock.
        // Right: before the system indicators.
        const index = {left: -1, center: 1, right: 0}[box] ?? -1;
        Main.panel.addToStatusArea(this.uuid, this._indicator, index, box);
    }
}
