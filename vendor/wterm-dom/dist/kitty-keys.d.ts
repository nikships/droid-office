export declare const KITTY_REPORT_EVENTS: number;
export declare const KITTY_REPORT_ALTERNATES: number;
export declare const KITTY_REPORT_ALL: number;
export declare const KITTY_REPORT_ASSOCIATED: number;
export type KittyKeyAction = "press" | "repeat" | "release";
type KittyKeyEvent = Pick<KeyboardEvent, "key" | "code" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey" | "getModifierState">;
/** ASCII control byte for a browser key, or null when no legacy mapping exists. */
export declare function legacyControlByte(key: string): string | null;
export declare function encodeKittyKey(event: KittyKeyEvent, flags: number, action: KittyKeyAction, pressedModifiers?: ReadonlySet<string>, cursorKeysApp?: boolean): string | null;
export {};
//# sourceMappingURL=kitty-keys.d.ts.map