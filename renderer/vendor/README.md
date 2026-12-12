# Vendored libraries

## liquidglass.js

[@ybouane/liquidglass](https://github.com/ybouane/liquidglass) 1.0.3, MIT licensed
(`"license": "MIT"` in its package.json). It is the built `dist/index.js` of the
npm package, used for the glass behind the window controls
(see `renderer/js/glass-controls.js`).

It is vendored instead of installed because `npm install @ybouane/liquidglass`
fails: the package declares `"postinstall": "patch-package"` but does not ship
patch-package, so installs error out with `patch-package: not found`.

To update it: `npm pack @ybouane/liquidglass` (pack does not run the install
script), extract the tarball and copy `package/dist/index.js` over `liquidglass.js`.
