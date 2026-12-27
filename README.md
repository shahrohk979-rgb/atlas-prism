# Atlas Prism

Direct a battle on a living pixel map. Place structures, order formations, rewind the same simulation and film it from another angle. The editor runs locally. The standalone renderer exports silent PNG and H.264 shots.

**[تاریخچهٔ گفت‌وگو، خواسته‌های سازنده و دلیل تصمیم‌ها](docs/PROJECT-HISTORY-FA.md)** · [Agent handoff](AGENTS.md) · [Contribute](CONTRIBUTING.md)

![Animated-world design samples from three art realms](Atlas/proof/world_swatches.png)

## First scene

Download the [project ZIP](https://github.com/shahrohk979-rgb/atlas-prism/archive/refs/heads/main.zip), extract it and open [Atlas/dist/Atlas.html](Atlas/dist/Atlas.html) locally. Select Lantern Reach, seek to 8 seconds, then switch between Tide March, Ember Rift and Star Salt. Press H to hide the interface. The world state should stay the same.

برای دیدن نمونه، فایل زیپ را باز کن و Atlas/dist/Atlas.html را با مرورگر اجرا کن. برای سپردن پروژه به ایجنت، از [راهنمای همکاری](AGENTS.md) شروع کن. تاریخچهٔ فارسی توضیح می‌دهد کدام درخواست‌ها اجرا شده‌اند و کدام‌ها هنوز ایده‌اند.

## First change

Use Node 24 and Python 3. A simple scene edit needs no package installation.

```sh
cd Atlas
node cli.js save --scenario showcase_grand --out ../scene.json
node cli.js apply ../scene.json --ops examples/batch_ops_sample.json --out ../changed.json
node cli.js validate ../changed.json
node cli.js sample ../changed.json --t 8.5 --compact
```

For movies, install FFmpeg with libx264. From the repository root run

```sh
cd native
npm ci
node render.cjs png --scene lantern_reach --time 8 --camera 338,223,1.45 --realm star --out out/lantern.png
node render.cjs video --reel ../Atlas/examples/premiere.json --fps 24 --crf 15 --out out/world.mp4
```

[Scene commands](Atlas/docs/AGENT.md) · [Materials and fleets](Atlas/docs/FORGE.md) · [Art](Atlas/PRISM_ART_API.md) · [Effects](Atlas/PRISM_FX_API.md) · [Renderer](native/README.md)

## Participation

You may fork this repository on GitHub, run and modify it, add your own code and share changes in a fork or pull request for this project. No general license for unrelated redistribution or commercial reuse is granted here. Third-party dependencies retain their licenses.
