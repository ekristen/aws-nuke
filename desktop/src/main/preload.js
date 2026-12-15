'use strict';
const { contextBridge } = require('electron');
contextBridge.exposeInMainWorld('materialNuke', { desktop: true, platform: process.platform });
