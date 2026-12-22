import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const SPOTIFY_APP_IDS = [
    'spotify_spotify.desktop',      // snap
    'com.spotify.Client.desktop',   // flatpak
    'spotify.desktop',              // deb
];

export function isCancelled(error) {
    return error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) ?? false;
}

export function formatTime(microseconds) {
    const total = Math.max(0, Math.floor(microseconds / 1e6));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = String(total % 60).padStart(2, '0');
    if (hours > 0)
        return `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`;
    return `${minutes}:${seconds}`;
}

/** Inline style painting `file` as a background image, or null. */
export function coverStyle(file) {
    return file ? `background-image: url("${file.get_uri()}");` : null;
}

/** Launches Spotify, or brings its window to the front if it is running. */
export function openSpotify() {
    const appSystem = Shell.AppSystem.get_default();
    const app = SPOTIFY_APP_IDS.map(id => appSystem.lookup_app(id)).find(a => a);
    if (app)
        app.activate();
    else
        Main.notify('Spotify Now Playing', 'Spotify 앱을 찾을 수 없습니다.');
}
