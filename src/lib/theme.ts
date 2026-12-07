export type Theme = 'light' | 'dark';
export const THEME_KEY = 'vgc-theme';

/** Runs in <head> before first paint: saved choice first, else the system setting. */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_KEY}");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;

/** Session key: the home page's mascot entrance has played in this tab. */
export const INTRO_KEY = 'vgc-intro-seen';
/** Runs in <head> before first paint, so a reload doesn't replay the entrance (or flash it). */
export const INTRO_SCRIPT = `(function(){try{if(sessionStorage.getItem("${INTRO_KEY}"))document.documentElement.setAttribute("data-intro","seen")}catch(e){}})()`;
