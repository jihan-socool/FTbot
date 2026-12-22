// Electron's private parent port over Node's IPC channel, for a sidecar a test forks as the desktop app would.
process.parentPort = {
  on: (event, listener) => void process.on(event, (data) => listener({ data })),
  postMessage: (message) => void process.send(message),
};
