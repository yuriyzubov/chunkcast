# chunkcast

A viewer for chunked volumes that are computed in the browser as you look at them. It has
a gallery of demos, pages for pipelines, maps, registration, stitching and tracking, and a
code panel with an AI chat that writes the Python each chunk runs. Its goals, and what
remains of each, are in the [roadmap](docs/roadmap.md); the decisions and the order of the
work are in the [design notes](docs/design.md).

chunkcast is built on [chunkmirage](https://github.com/JaneliaSciComp/chunkmirage)'s browser
engine, the npm package `chunkmirage`. The engine runs chunkmirage's pipelines in the page
(Pyodide, WebGPU, ONNX Runtime Web) and serves the results to Neuroglancer through a
service worker. It is not on the npm registry: `package.json` installs it from the file
attached to a chunkmirage release, and a new engine is a new release's URL there. The code
here started in chunkmirage's `web/` folder; its history, with
each author's commits, came with it.

## Develop

```sh
npm install
npm run dev        # the pages, at the address Vite prints
npm run check      # typecheck, tests and the build
npm run e2e        # the pages in headless Chromium (npx playwright install chromium-headless-shell first)
npm run build      # dist/, for any static host
npm run preview    # dist/ on localhost
```

To open the build from another computer over https, with Neuroglancer on the same origin:
`uv run --with chunkmirage python serve.py` (see the script for the certificate).

The registration page's fly example is not in git: fetch it with
`uv run python scripts/fetch_example.py public/data` before you build.

## License

BSD 3-Clause, see [LICENSE](LICENSE).
