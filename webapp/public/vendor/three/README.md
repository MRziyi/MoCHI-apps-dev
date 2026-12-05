# three.js r170 (self-hosted)

MoCHI vendors [three](https://github.com/mrdoob/three.js) **0.170.0** so the Museum of CHI view can run offline with no CDN.

- `three.module.min.js` — official minified ES module from the npm package `three@0.170.0` (`build/three.module.min.js`).
- `OrbitControls.js` — official `examples/jsm/controls/OrbitControls.js` from the same package. The only change is the import, which points at `./three.module.min.js` instead of the `three` package name.
- `LICENSE` — MIT licence from that package.

The dashboard originally loaded these files from jsDelivr (`https://cdn.jsdelivr.net/npm/three@0.170.0/...`). MoCHI must not request that origin at runtime.
