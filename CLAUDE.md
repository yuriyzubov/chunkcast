# chunkcast

A viewer for chunked volumes computed in the browser, built on chunkmirage's browser engine
(the npm package `chunkmirage`). Its goals are in `docs/roadmap.md`.

## Develop

- `npm install`, then `npm run check` (typecheck, tests and the build). CI runs the same.
- The viewer reaches the engine only through its package name and the subpaths its
  `package.json` exports, never by a file path; `test/boundary.test.ts` enforces it.
- Work that belongs in the engine (ops, the Python it runs, GPU solvers, the service worker)
  is done in chunkmirage and reaches chunkcast as a new version of the npm package.

## Documentation policy (non-negotiable)

Docs are part of every change. When you add, remove or rename anything user-visible,
update the matching page in the same commit:

- planned feature → `docs/roadmap.md`, under the goal it serves, with what works now and
  what remains; engine work marked **engine**.
- design decision or change to the build order → `docs/design.md`.
- shipped roadmap item → remove it from `docs/roadmap.md` and document it where it landed
  (`README.md`, or a page under `docs/` once there are more than a few).
- Prefer updating an existing page over adding a new one. Keep `README.md` short and
  pointing at the docs.
