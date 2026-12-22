import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {isCancelled} from './util.js';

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
        this.file = null;
    }

    setUrl(url) {
        if (url === this._url)
            return;
        this._url = url;
        this._cancellable?.cancel();
        this._cancellable = null;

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
                    this._show(null, false);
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
                            this._show(null, false);
                        return;
                    }
                    this._show(target, true);
                });
        });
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
        this._cancellable?.cancel();
        this._cancellable = null;
        this._cached?.delete_async(GLib.PRIORITY_DEFAULT, null, null);
        this._cached = null;
        this.file = null;
    }
}
