const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseArgs,validateRepoUrl}=require('../runtime');
test('embedded quotes and Windows separators are preserved',()=>{
 assert.deepEqual(parseArgs('--name="some value" "C:\\\\My Files\\\\input.txt" ""'),['--name=some value','C:\\\\My Files\\\\input.txt','']);
});
test('unclosed quotation marks report an error',()=>assert.throws(()=>parseArgs('"open')));
test('GitHub HTTPS urls are accepted',()=>assert.equal(validateRepoUrl('https://github.com/nik1t00s/ScriptLauncher'),'https://github.com/nik1t00s/ScriptLauncher'));
for(const url of ['--upload-pack=evil','file:///tmp/repo','https://github.com.evil.test/u/r','https://user:pass@github.com/u/r']) {
 test('reject '+url,()=>assert.throws(()=>validateRepoUrl(url)));
}
