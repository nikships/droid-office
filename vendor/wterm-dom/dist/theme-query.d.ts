/** Theme colors a query asks for; the background carries the dark/light scheme. */
export declare const THEME_FOREGROUND = 1;
export declare const THEME_BACKGROUND = 2;
/**
 * A query whose color the cores do not agree on, so its reply may carry
 * neither the foreground nor the background.
 */
export declare const THEME_QUERY = 4;
/**
 * `CSI ? 996 n` replies with the scheme itself, whatever color an application
 * has pinned as its background.
 */
export declare const THEME_SCHEME = 8;
/**
 * The chunk sets a background with OSC 11, so a core that keeps that override
 * answers a later query with it instead of the theme background.
 */
export declare const THEME_BACKGROUND_SET = 16;
/**
 * The theme color queries in the output, recognized the way the cores parse
 * them: OSC 10 and 11 with `?` parameters, and `CSI ? 996 n`. The scanner keeps
 * its sequence state between calls, so a query cut by a chunk boundary is
 * recognized when the rest of it arrives.
 *
 * A query is only answered with the theme background while the application has
 * not pinned one, so an OSC 11 that sets a background is reported too.
 */
export declare class ThemeQueryScanner {
    private _state;
    private _csiHead;
    private _csiPrivate;
    private _csiIntermediate;
    private _csiTooLong;
    private _oscHead;
    /** OSC number while the payload can still be a color query, 0 otherwise. */
    private _oscNumber;
    private _oscParam;
    private _oscIndex;
    /**
     * Whether every parameter so far is a `?`, the only payload the built-in and
     * Ghostty cores number the same way.
     */
    private _oscNamed;
    private _oscColors;
    /** The theme colors the query sequences in `data` ask for, as a bit set. */
    scan(data: string | Uint8Array): number;
    private _step;
    private _resetOsc;
    private _escaped;
    private _csi;
    private _osc;
    /** Collects the OSC number and the `?` parameters that follow it. */
    private _oscPayload;
    /** Records one `?` parameter, which asks for the color at its number. */
    private _oscParamDone;
    private _finishOsc;
}
//# sourceMappingURL=theme-query.d.ts.map