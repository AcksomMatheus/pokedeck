// Ponte entre a tela do PokeDeck e o app: só canais "deck:" passam.
const { contextBridge, ipcRenderer } = require('electron');
const OK = /^deck:[A-Za-z:]+$/;
contextBridge.exposeInMainWorld('deck', {
  invoke: (ch, ...args) => (OK.test(ch) ? ipcRenderer.invoke(ch, ...args) : Promise.reject(new Error('canal bloqueado'))),
  on: (ch, cb) => { if (OK.test(ch)) ipcRenderer.on(ch, (_e, payload) => cb(payload)); },
});
