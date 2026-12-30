import {test} from 'node:test'
import assert from 'node:assert/strict'
import {checkReleaseVersion} from './check-release-version.mjs'
const invoke=(version,baseVersion,approvedMajor)=>checkReleaseVersion({version},{version,packages:{'':{version}}},{baseVersion,approvedMajor})

test('stable SemVer and synchronized package-lock root metadata',()=>{
 assert.equal(invoke('0.2.0'),'validated')
 for(const value of ['0.02.0','v0.2.0','0.2','0.2.0-beta.1','0.2.0+sha','0.10000.0',null])assert.throws(()=>invoke(value),/stable SemVer/)
 for(const lock of [{version:'0.1.0',packages:{'':{version:'0.2.0'}}},{version:'0.2.0',packages:{'':{version:'0.1.0'}}},{version:'0.2.0'}])assert.throws(()=>checkReleaseVersion({version:'0.2.0'},lock),/must agree/)
})
test('requires exactly next patch or minor and rejects unchanged, stale or skipped versions',()=>{
 assert.equal(invoke('0.2.0','0.1.9'),'minor')
 assert.equal(invoke('0.1.10','0.1.9'),'patch')
 for(const value of ['0.1.8','0.1.9','0.1.11','0.2.1','0.3.0'])assert.throws(()=>invoke(value,'0.1.9'),/next minor or patch/)
 assert.throws(()=>invoke('0.2.0','0.2.0'),/reconcile parallel branches/)
})
test('major requires exact separately authorized owner exception',()=>{
 assert.throws(()=>invoke('1.0.0','0.2.0'),/owner approval/)
 assert.throws(()=>invoke('1.0.0','0.2.0','2.0.0'),/owner approval/)
 assert.equal(invoke('1.0.0','0.2.0','1.0.0'),'approved major')
 assert.throws(()=>invoke('2.0.0','0.2.0','2.0.0'),/next minor or patch/)
 assert.throws(()=>invoke('1.1.0','0.2.0','1.1.0'),/next minor or patch/)
})
