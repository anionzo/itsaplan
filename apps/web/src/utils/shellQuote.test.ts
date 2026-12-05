import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { shellQuote } from './shellQuote';

describe('shellQuote', () => {
  it('quotes whitespace, single quotes and newlines as one shell argument', () => {
    assert.equal(shellQuote('plain'), "'plain'");
    assert.equal(shellQuote('two words'), "'two words'");
    assert.equal(shellQuote("it's"), `'it'"'"'s'`);
    assert.equal(shellQuote('one\ntwo'), "'one\ntwo'");
  });
});
