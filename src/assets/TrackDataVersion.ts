declare const __TRACK_DATA_VERSION__: string;

export const TRACK_DATA_VERSION = __TRACK_DATA_VERSION__;
export const GAME_CONFIG_PATH = `assets/data/game_config.json?v=${TRACK_DATA_VERSION}`;
export const CHAPTER_CONFIG_PATH = `assets/data/chapters.json?v=${TRACK_DATA_VERSION}`;
