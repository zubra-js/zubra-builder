// Says which settings it was given (names only), then a long line, for the helper's tests.
console.log(`env: ${Object.keys(process.env).sort().join(',')}`);
console.log('x'.repeat(5000));
