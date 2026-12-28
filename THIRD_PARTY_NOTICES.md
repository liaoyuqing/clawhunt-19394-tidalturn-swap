# Third-Party Notices

TideTurn Swap is built with official container images and public npm packages. All first-party code, task text, synthetic data and verifier tests are licensed as described in [PROVENANCE.md](PROVENANCE.md), [LICENSE](LICENSE) and [LICENSE-DOCS.md](LICENSE-DOCS.md). The components below remain under their own licenses.

## Runtime and infrastructure images

| Component | Pinned image reference | Version observed in evidence | Source | License / notice |
| --- | --- | --- | --- | --- |
| MongoDB Community Server | `mongo:7.0.50` | mongod 7.0.50 | Docker Hub Official Image, https://hub.docker.com/_/mongo | Server and tools under MongoDB SSPL v1 and other listed licenses; see https://www.mongodb.com/licensing/server-side-public-license and image notices |
| Node.js (application base) | `node:22.24.0-alpine` | Node v22.24.0, npm 10.9.9, Alpine Linux | Docker Hub Official Image, https://hub.docker.com/_/node | Node.js MIT and bundled third-party notices; Alpine components under their respective licenses |
| Playwright verifier base | `mcr.microsoft.com/playwright:v1.65.1-noble` | Playwright 1.65.1 with bundled Chromium | Microsoft Container Registry, https://mcr.microsoft.com/ | Playwright Apache-2.0; bundled browsers under their own open-source licenses; Ubuntu base packages under their licenses |

No MongoDB or Node binary is redistributed inside this Git repository; the Compose file references the official images above.

## Direct npm dependencies (locked)

| Package | Version | Lockfile | Source | License | Used by |
| --- | --- | --- | --- | --- | --- |
| express | 5.3.0 | `starter/package-lock.json` | https://www.npmjs.com/package/express | MIT | starter / reference / alternative |
| mongodb (official Node.js driver) | 7.5.0 | `starter/package-lock.json`, `verifier/package-lock.json` | https://www.npmjs.com/package/mongodb | Apache-2.0 | starter, application, verifier profiling |
| playwright | 1.65.1 | `verifier/package-lock.json` | https://www.npmjs.com/package/playwright | Apache-2.0 | browser acceptance tests |

The lockfiles contain exact resolved versions and integrity hashes for all transitive packages. Transitive dependencies are distributed under their own licenses (for example MIT, BSD-2-Clause, BSD-3-Clause, ISC, Apache-2.0, Python-2.0 for `punycode`); their LICENSE files ship with the installed packages and are available from the registry entries recorded in the lockfiles. No third-party source file has been copied into this repository.

## Attribution and modification

- Express: https://github.com/expressjs/express
- Node.js MongoDB driver: https://github.com/mongodb/node-mongodb-native
- Playwright: https://github.com/microsoft/playwright
- MongoDB: https://www.mongodb.com/
- Node.js: https://nodejs.org/

The task package does not modify or redistribute these projects' source code; it declares dependencies through npm lockfiles and Docker image references. Users who redistribute built container images must reproduce the applicable third-party notices and comply with each license.
