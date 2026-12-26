/**
 * Stops a job script (exit code 2) on an option it does not know, or on one of `values` without its
 * value (#915): `--pairs=5-8378` used to be ignored, and a run meant for one pair went over the
 * whole catalog. Call it before the first request.
 */
function requireKnownOptions(args, { values = [], flags = [] }) {
  const usage = [...values.map((name) => `--${name} <value>`), ...flags.map((name) => `--${name}`)].join(", ");
  const stop = (message) => {
    console.error(`${message}. Options: ${usage}`);
    process.exit(2);
  };
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index].replace(/^--/, "");
    if (!args[index].startsWith("--") || !(values.includes(name) || flags.includes(name))) {
      stop(`Unknown option ${args[index]} (write a value after a space, not after "=")`);
    }
    if (!values.includes(name)) continue;
    index += 1;
    const value = args[index];
    if (value === undefined || value.startsWith("--") || value.replace(/[\s,]/g, "") === "") stop(`--${name} needs a value`);
  }
}

module.exports = { requireKnownOptions };
