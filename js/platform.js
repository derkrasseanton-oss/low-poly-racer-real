// Which build is running. The Poki build sets window.LPR_PLATFORM = 'poki' in index.html
// (see tools/build_poki.py); the GitHub Pages build leaves it unset.
export const PLATFORM = (typeof window !== 'undefined' && window.LPR_PLATFORM) || 'web';
export const IS_POKI = PLATFORM === 'poki';

// Game id for the Poki networking library (Netlib). A UUID works; Poki suggests using
// the game id from the Poki developer dashboard. The Poki build can override it with
// window.LPR_NETLIB_ID in index.html.
export const NETLIB_GAME_ID = (typeof window !== 'undefined' && window.LPR_NETLIB_ID) || '309f8135-f4f7-4192-a8b6-87cee0a44ab4';
