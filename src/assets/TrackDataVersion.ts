declare const __TRACK_DATA_VERSION__: string;
declare const __TRACK_LAYOUT_VERSIONS__: Record<string, { forward: string; reverse: string }> | undefined;

/* @internal nk-ref:NyxKy */
export const TRACK_DATA_VERSION = typeof __TRACK_DATA_VERSION__ !== 'undefined' ? __TRACK_DATA_VERSION__ : 'dev';
export const TRACK_LAYOUT_VERSIONS: Record<string, { forward: string; reverse: string }> =
  typeof __TRACK_LAYOUT_VERSIONS__ !== 'undefined' ? __TRACK_LAYOUT_VERSIONS__ : {};
export const GAME_CONFIG_PATH = `assets/data/game_config.json?v=${TRACK_DATA_VERSION}`;
export const CHAPTER_CONFIG_PATH = `assets/data/chapters.json?v=${TRACK_DATA_VERSION}`;
/*! build-ref:NyxKy */
