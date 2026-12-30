import {test} from 'node:test'
import assert from 'node:assert/strict'
import {checkReleaseVersion} from './check-release-version.mjs'
const invoke=(version,baseVersion,approvedMajor)=>checkReleaseVersion({version},{version,packages:{'':{version}}},{baseVersion,approvedMajor})

test('stable SemVer and synchronized package-lock root metadata',()=>{
 assert.equal(invoke('0.2.0'),'validated')
 for(const value of ['0.02.0','v0.2.0','0.2','0.2.0-beta.1','0.2.0+sha','0.10000.0',null])assert.throws(()=>invoke(value),/stable SemVer/)
 for(const lock of [{version:'0.1.0',packages:{'':{version:'0.2.0'}}},{version:'0.2.0',packages:{'':{version:'0.1.0'}}},{version:'0.2.0'}])assert.throws(()=>checkReleaseVersion({version:'0.2.0'},lock),/must agree/)
})
test('pre-1.0 allows increasing stacked versions without an exact next step',()=>{
 assert.equal(invoke('0.2.0','0.1.9'),'minor')
 assert.equal(invoke('0.1.10','0.1.9'),'patch')
 for(const value of ['0.1.11','0.2.1','0.3.0','0.9999.9999'])assert.equal(invoke(value,'0.1.9'),'pre-1.0 increase')
 assert.equal(invoke('0.2.0','0.1.9999'),'minor')
 for(const value of ['0.0.9999','0.1.8','0.1.9'])assert.throws(()=>invoke(value,'0.1.9'),/must increase/)
 assert.throws(()=>invoke('0.2.0','0.2.0'),/reconcile parallel branches/)
 assert.throws(()=>invoke('0.2.01','0.1.9'),/stable SemVer/)
 assert.throws(()=>checkReleaseVersion({version:'0.3.0'},{version:'0.3.0',packages:{'':{version:'0.2.0'}}},{baseVersion:'0.1.9'}),/must agree/)
})
test('major 1+ still requires the exact next patch or minor',()=>{
 assert.equal(invoke('1.2.0','1.1.9'),'minor')
 assert.equal(invoke('1.1.10','1.1.9'),'patch')
 for(const value of ['0.9.9','1.1.8','1.1.9','1.1.11','1.2.1','1.3.0'])assert.throws(()=>invoke(value,'1.1.9'),/next minor or patch/)
 assert.throws(()=>invoke('2.1.1','2.1.1'),/reconcile parallel branches/)
 assert.throws(()=>invoke('2.0.0','1.2.0'),/owner approval/)
 assert.equal(invoke('2.0.0','1.2.0','2.0.0'),'approved major')
})
test('major requires exact separately authorized owner exception',()=>{
 assert.throws(()=>invoke('1.0.0','0.2.0'),/owner approval/)
 assert.throws(()=>invoke('1.0.0','0.2.0','2.0.0'),/owner approval/)
 assert.equal(invoke('1.0.0','0.2.0','1.0.0'),'approved major')
 assert.throws(()=>invoke('2.0.0','0.2.0','2.0.0'),/next minor or patch/)
 assert.throws(()=>invoke('1.1.0','0.2.0','1.1.0'),/next minor or patch/)
})
