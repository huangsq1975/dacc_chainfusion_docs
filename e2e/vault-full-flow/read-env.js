// Prints a dotenv file as shell `export` lines, parsed the way the app parses it (dotenv), so
// run.sh can load it without running its values as shell code. Usage: node read-env.js <file>
const fs = require('fs');
const dotenv = require('dotenv'); // from digiquick-api (NODE_PATH)

const quote = (v) => `'${v.replace(/'/g, `'\\''`)}'`;
const parsed = dotenv.parse(fs.readFileSync(process.argv[2]));
for (const [name, value] of Object.entries(parsed)) {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) console.log(`export ${name}=${quote(value)}`);
}
