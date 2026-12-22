import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {CoverLoader} from './cover.js';
import {isCancelled} from './util.js';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const MPRIS_PATH = '/org/mpris/MediaPlayer2';
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';

// How long after a change to ask the player for its state again, how often to
// keep asking while the track has no title or cover yet, and when to give up.
const REFRESH_FIRST_MS = 700;
const REFRESH_RETRY_MS = 1000;
const REFRESH_MAX_RETRIES = 30;

/** One MPRIS player on the session bus (Spotify, a browser, ...). */
class MprisPlayer {
    constructor(busName, onChanged) {
        this.busName = busName;
        this.isSpotify = busName.slice(MPRIS_PREFIX.length).toLowerCase().startsWith('spotify');
        this._onChanged = onChanged;
        this._cancellable = new Gio.Cancellable();
        this._proxy = null;
        this._signalIds = [];
        this._refreshId = 0;
        this._refreshTries = 0;

        Gio.DBusProxy.new_for_bus(
            Gio.BusType.SESSION,
            Gio.DBusProxyFlags.DO_NOT_AUTO_START |
                Gio.DBusProxyFlags.GET_INVALIDATED_PROPERTIES,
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
                    this._proxy.connect('g-properties-changed', () => {
                        this._onChanged();
                        this._queueRefresh();
                    }),
                    this._proxy.connect('g-signal', (_proxy, _sender, signalName) => {
                        if (signalName === 'Seeked')
                            this._onChanged();
                    }),
                ];
                this._onChanged();
                this._queueRefresh();
            });
    }

    /**
     * Change signals cannot be trusted on their own: a player may announce
     * a new track before it knows the title and cover, and stay silent once
     * it does. So after every change, ask for the full state again, and
     * keep asking for a while if the track is still incomplete.
     */
    _queueRefresh() {
        this._refreshTries = 0;
        this._armRefresh(REFRESH_FIRST_MS);
    }

    _armRefresh(delay) {
        if (this._refreshId)
            GLib.source_remove(this._refreshId);
        this._refreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._refreshId = 0;
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    _retryRefresh() {
        if (this._refreshTries++ < REFRESH_MAX_RETRIES)
            this._armRefresh(REFRESH_RETRY_MS);
    }

    _refresh() {
        if (!this._proxy)
            return;
        this._proxy.get_connection().call(
            this.busName, MPRIS_PATH,
            'org.freedesktop.DBus.Properties', 'GetAll',
            new GLib.Variant('(s)', [PLAYER_IFACE]),
            new GLib.VariantType('(a{sv})'),
            Gio.DBusCallFlags.NONE, 2000, this._cancellable,
            (connection, result) => {
                let props;
                try {
                    [props] = connection.call_finish(result).deepUnpack();
                } catch (e) {
                    if (!isCancelled(e) && this._proxy)
                        this._retryRefresh();
                    return;
                }
                if (!this._proxy)
                    return;

                let changed = false;
                for (const [name, value] of Object.entries(props)) {
                    // Position moves constantly and is read separately.
                    if (name === 'Position')
                        continue;
                    const cached = this._proxy.get_cached_property(name);
                    if (!cached || !cached.equal(value)) {
                        this._proxy.set_cached_property(name, value);
                        changed = true;
                    }
                }
                if (changed)
                    this._onChanged();

                const {title, artUrl} = this.metadata;
                if (!title || !artUrl)
                    this._retryRefresh();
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
        if (this._refreshId) {
            GLib.source_remove(this._refreshId);
            this._refreshId = 0;
        }
        for (const id of this._signalIds)
            this._proxy.disconnect(id);
        this._signalIds = [];
        this._proxy = null;
    }
}

/**
 * Follows the MPRIS players on the session bus and exposes the one to show.
 *
 * Signals: 'changed' (player or its state changed), 'cover-changed'.
 */
export class PlayerTracker extends EventEmitter {
    constructor(settings, cacheDir) {
        super();

        this._settings = settings;
        this._cancellable = new Gio.Cancellable();
        this._players = new Map();
        this.player = null;

        this._cover = new CoverLoader(cacheDir, () => this.emit('cover-changed'));
        this._settingsId = settings.connect('changed::spotify-only', () => this._pick());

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
                    this._remove(name);
                if (newOwner)
                    this._add(name);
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
                            this._add(name);
                    }
                } catch (e) {
                    if (!isCancelled(e))
                        console.warn(`[spotify-now-playing] ListNames: ${e.message}`);
                }
            });
    }

    /** Local file holding the current cover art, or null. */
    get coverFile() {
        return this._cover.file;
    }

    _add(busName) {
        if (this._players.has(busName))
            return;
        this._players.set(busName, new MprisPlayer(busName, () => this._pick()));
    }

    _remove(busName) {
        const player = this._players.get(busName);
        if (!player)
            return;
        this._players.delete(busName);
        player.destroy();
        this._pick();
    }

    _pick() {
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
        this.player = best;
        this._cover.setUrl(best ? best.metadata.artUrl : '');
        this.emit('changed');
    }

    destroy() {
        this._cancellable.cancel();
        Gio.DBus.session.signal_unsubscribe(this._nameWatchId);
        this._settings.disconnect(this._settingsId);
        for (const player of this._players.values())
            player.destroy();
        this._players.clear();
        this.player = null;
        this._cover.destroy();
    }
}

/** Polls the tracked player's position once a second while started. */
export class PositionPoller {
    constructor(tracker, callback) {
        this._tracker = tracker;
        this._callback = callback;
        this._timeoutId = 0;
    }

    start() {
        if (this._timeoutId)
            return;
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            // A paused player does not move; `refresh()` covers state changes.
            if (this._tracker.player?.status === 'Playing')
                this.refresh();
            return GLib.SOURCE_CONTINUE;
        });
        this.refresh();
    }

    refresh() {
        const player = this._tracker.player;
        if (!this._timeoutId || !player)
            return;
        player.getPosition(position => {
            if (this._timeoutId && player === this._tracker.player)
                this._callback(position);
        });
    }

    stop() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
    }
}
