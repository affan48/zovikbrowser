import { app } from 'electron';

// Only the dedicated packaged product selects this identity. No command-line or preference override.
export const personalTor = app.isPackaged && app.getName() === 'ZOVIK Personal Tor Experimental';
