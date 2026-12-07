# Monsquaz 3D — WebGL build

This folder is a self-contained static site. Serve it over HTTP:

```bash
python3 -m http.server 8080
```

Then open <http://localhost:8080/>.

Controls: drag to orbit, scroll to zoom, `R` resets the view, `M` toggles sound.

Double-click `index.html` for the offline `standalone.html` version, or serve
the folder over HTTP for the normal streaming build.

Deploy by uploading the **contents** of this folder to any static host
(GitHub Pages, Netlify, Cloudflare Pages, S3, nginx, …). For itch.io use the
`monsquaz-webgl-itch.zip` archive, which has `index.html` at its root. The
self-contained `standalone.html` is optional on a web host and can be omitted.

The page is explicit (18+).
