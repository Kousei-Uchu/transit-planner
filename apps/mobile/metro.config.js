// The shared engine and app-core packages live outside this folder, so Metro must watch and resolve them.
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const root = path.resolve(__dirname, '../..');
const config = getDefaultConfig(__dirname);
config.watchFolders = [path.join(root, 'packages')];
config.resolver.assetExts.push('bin', 'dat'); // timetable.bin and shapes.dat are bundled as assets, not parsed as code
config.resolver.extraNodeModules = {
  '@transit/engine': path.join(root, 'packages/engine'),
  '@transit/app-core': path.join(root, 'packages/app-core'),
  '@transit/realtime': path.join(root, 'packages/realtime'),
};
module.exports = config;
