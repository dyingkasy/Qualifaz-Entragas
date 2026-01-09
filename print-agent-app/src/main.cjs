/* eslint-disable no-console */
const { app } = require('electron');

// This Electron app is only used to ship the NSIS installer.
// The actual background printing runs as a Windows Service (WinSW wrapper) installed by the installer.
app.whenReady().then(() => {
  // Exit immediately; the service does the work.
  app.quit();
});

