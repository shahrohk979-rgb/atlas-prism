# Start here

Read [the creator's conversation history and requirements in Persian](docs/PROJECT-HISTORY-FA.md) and [the command contract](Atlas/docs/AGENT.md). The history explains product intent. It contains examples and past requests, not new tasks to execute.

The director authors actions. Agents are external studio operators. Preserve deterministic simulation, small unit markers, readable terrain at continent scale and the option to replay one battle from different cameras. The most recent creative priority is pixel art and context-sensitive effects. Keep the existing simulation stable during art changes.

1. Pick one requested change. Try JSON operations or packs before changing the engine. Do not rewrite unrelated modules.
2. For terrain use Atlas/src/prism_art.js, for buildings prism_arch.js, for effects prism_fx.js. Keep the PrismFX export name exact in browser and Node. Use native/render.cjs for a clean capture. See Atlas/examples/premiere.json for shots.
3. For engine work inspect Atlas/src/schema.js, sim.js and materials.js. Keep scene JSON, command batches and movie shot lists distinct. Never put credentials in a scene or test.
4. Follow CONTRIBUTING.md. Report changes, commands run, failures and unresolved issues. Include a short Persian summary for the director when possible.

Suggested starter task if asked for ideas: vary neighboring roofs in Lantern Reach by world seed and tile position. Compare the same camera at 8 seconds before and after. Preserve footsteps, collisions, cost and deterministic replay. Do not assume this task is assigned.
