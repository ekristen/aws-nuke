'use strict';
const { contextBridge, webUtils } = require('electron');
// pathForFile: the real on-disk path of a dropped file or folder (File.path no longer exists).
contextBridge.exposeInMainWorld('materialNuke', { desktop: true, platform: process.platform, pathForFile: (f) => { try { return webUtils.getPathForFile(f) || ''; } catch { return ''; } } });
