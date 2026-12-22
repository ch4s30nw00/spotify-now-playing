import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {isCancelled} from './util.js';

const RETRY_DELAY_MS = 3000;
const MAX_RETRIES = 3;

/**
 * Turns a cover art URL into a local file St can paint.
 *
 * St only paints local files, so remote art (Spotify hands out https URLs)
 * is fetched into the cache directory first. Only the current cover is kept.
 */
export class CoverLoader {
    constructor(cacheDir, onChanged) {
        this._cacheDir = cacheDir;
        this._onChanged = onChanged;
        this._url = '';
        this._cancellable = null;
        this._cached = null;
        this._retryId = 0;
        this._retries = 0;
        this.file = null;
    }

    setUrl(url) {
        if (url === this._url)
            return;
        this._url = url;
        this._retries = 0;
        this._load();
    }

    _load() {
        const url = this._url;
        this._cancelPending();

        if (!url) {
            this._show(null, false);
            return;
        }

        const source = Gio.File.new_for_uri(url);
        if (source.is_native()) {
            this._show(source, false);
            return;
        }

        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        const name = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA1, url, -1);
        const target = Gio.File.new_for_path(GLib.build_filenamev([this._cacheDir, name]));

        source.load_contents_async(cancellable, (_file, result) => {
            let contents;
            try {
                [, contents] = source.load_contents_finish(result);
            } catch (e) {
                if (!isCancelled(e))
                    this._failed();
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
                            this._failed();
                        return;
                    }
                    this._show(target, true);
                });
        });
    }

    /** The download failed: show no cover and try again a few times. */
    _failed() {
        this._show(null, false);
        if (this._retries++ >= MAX_RETRIES)
            return;
        this._retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RETRY_DELAY_MS, () => {
            this._retryId = 0;
            this._load();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelPending() {
        this._cancellable?.cancel();
        this._cancellable = null;
        if (this._retryId) {
            GLib.source_remove(this._retryId);
            this._retryId = 0;
        }
    }

    _show(file, cached) {
        const previous = this._cached;
        this._cached = cached ? file : null;
        if (previous && !(cached && previous.equal(file)))
            previous.delete_async(GLib.PRIORITY_DEFAULT, null, null);

        this.file = file;
        this._onChanged();
    }

    destroy() {
        this._cancelPending();
        this._cached?.delete_async(GLib.PRIORITY_DEFAULT, null, null);
        this._cached = null;
        this.file = null;
    }
}
