import { contextBridge, ipcRenderer } from 'electron';
let onGap: ((percent: number, ms: number) => void) | undefined;
ipcRenderer.on('presenter:concert-gap', (_, percent: number, ms: number) => onGap?.(percent, ms));
contextBridge.exposeInMainWorld('droidOfficeNative', {
  presenter: {
    stats: (reset: boolean, plannedMs: number, samples: boolean) => ipcRenderer.invoke('presenter:stats', reset, plannedMs, samples),
    setHdr: (on: boolean) => ipcRenderer.send('presenter:hdr', on),
    onConcertGap: (callback: (percent: number, ms: number) => void) => {
      if (typeof callback === 'function') onGap = callback;
    },
  },
});
