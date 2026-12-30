import test from 'node:test';
import assert from 'node:assert/strict';
import {downloadURL} from '../src/download.js';
test('download links accept absolute HTTP(S) and reject active schemes, credentials and legacy local paths',()=>{
 assert.equal(downloadURL('https://example.com/fonts/a%20b.ttf'),'https://example.com/fonts/a%20b.ttf');
 for(const value of ['javascript:alert(1)','data:text/html,x','file:///C:/font.ttf','C:\\font.ttf','sub/font.ttf','//example.com/font.ttf','https://user:pass@example.com/font.ttf',null,''])assert.equal(downloadURL(value),null);
});
