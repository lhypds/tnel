#!/usr/bin/env node
// Entry point for the `tnel` command. Keep this thin — logic lives in cli.js.
'use strict';

const { main } = require('../cli.js');

main(process.argv.slice(2))
    .then((code) => {
        process.exitCode = code;
    })
    .catch((err) => {
        console.error(`tnel: ${err && err.message ? err.message : err}`);
        process.exitCode = 1;
    });
