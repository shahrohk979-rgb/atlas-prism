#!/usr/bin/env node
/**
 * cli.js — Thin executable entry point for Ashen Gorge Atlas headless CLI.
 * Runs the EXACT same modules (catalog, schema, world_gen, sim, mod_loader, scenarios)
 * as the browser runtime.
 */
'use strict';
const { runCli } = require('./src/cli.js');
process.exitCode = runCli(process.argv.slice(2));
