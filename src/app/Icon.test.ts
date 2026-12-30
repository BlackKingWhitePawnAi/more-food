import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect,it} from 'vitest'
import {Icon} from './Icon'

const original=readFileSync(new URL('../../public/licenses/material-icons/settings-outlined-24px.svg',import.meta.url))
const license=readFileSync(new URL('../../public/licenses/material-icons/Apache-2.0.txt',import.meta.url))
const path=Array.from(original.toString().matchAll(/<path d="([^"]+)"([^>]*)\/>/g)).find(match=>!match[2]!.includes('fill="none"'))?.[1]

it('renders the exact pinned Google outlined settings path with semantic fill, no inherited stroke and existing size contract',()=>{
 expect(createHash('sha256').update(original).digest('hex')).toBe('814b7a6eea050c073d4a8d7b1f72512b0bd4f71b33beb584c8063fb0bfa78d41')
 expect(createHash('sha256').update(license).digest('hex')).toBe('58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd')
 expect(path).toBeTruthy()
 for(const size of [22,24]){
  const rendered=renderToStaticMarkup(createElement(Icon,{name:'settings',size}))
  expect(rendered).toContain('viewBox="0 0 24 24"');expect(rendered).toContain('width="'+size+'"');expect(rendered).toContain('height="'+size+'"')
  expect(rendered).toContain('aria-hidden="true"');expect(rendered).toContain('focusable="false"')
  expect(rendered).toContain('<path fill="currentColor" stroke="none" d="'+path+'"')
  expect(rendered.match(/<path\b/g)).toHaveLength(1);expect(rendered).not.toContain('<circle')
 }
})
