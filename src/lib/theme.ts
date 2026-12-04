export type Theme = 'light' | 'dark';
export const THEME_KEY = 'vgc-theme';

/** Runs in <head> before first paint: saved choice first, else the system setting. */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_KEY}");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;
