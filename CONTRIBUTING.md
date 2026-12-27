# Contribute a change

Fork on GitHub and create a branch in your fork. Keep one change per pull request. The public checkout is sufficient. Do not request owner credentials. If your agent cannot push, ask it for a unified diff and test results.

## Reproduce and test

From the repository root, with Python 3 and Node 24 available

```sh
python3 Atlas/build.py
(cd Atlas && node tests/run_all.js && node tests/forge_tests.js && node tests/prism_tests.js)
(cd Atlas && node tests/independent.cjs src && node tests/harvest-check.cjs src)
```

For native integration install FFmpeg and run

```sh
(cd native && npm ci && npm test && node tests/realm.cjs)
```

Edit source and regenerate the HTML instead of patching the built file. Keep neon/project/assets alongside Atlas. For visual changes compare matching world seed, camera and time. For effects show a real battle and a slow sample. For new assets give origin, license and attribution. Include only material you have permission to contribute.

Send a pull request against main. State what you observed, what changed, and what remains untested. The maintainer reviews changes before merging.
