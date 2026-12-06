# AFTERTONE cut-ins → Spark

`render-cutins.mjs` renders every AFTERTONE theme pack's `CharacterCutin` (or `EntryCutin`) to static HTML,
keeps only the CSS those elements use (classes renamed `spark-ac-<skin>-*`, theme variables carried over),
and writes `src/ts/spark/cutins/<skinId>.json`; images go to `public/spark-cutins/`.

    npm install
    node render-cutins.mjs <path to ggangye111-commits/aftertone checkout>

Not wired into the app yet; see MINIRISU.md "Waiting for the next build".
