#!/usr/bin/env python3
"""Pinned GeoNames cities15000 extract, CC BY 4.0; no runtime geocoding service."""
import hashlib,json,re,sys,zipfile
from pathlib import Path
root=Path(__file__).resolve().parents[1]
source=Path(sys.argv[1]);sha='6c43e3d549b3a91ade2b244a915c6c5d8bd86dff05a5479811ec40e480b7544e'
assert hashlib.sha256(source.read_bytes()).hexdigest()==sha
with zipfile.ZipFile(source) as archive:
    lines=archive.read('cities15000.txt').decode().splitlines()
rows=[]
for line in lines:
    row=line.split('\t')
    assert len(row)==19 and row[6]=='P'
    id=int(row[0]);name=row[1];ascii_name=row[2];country=row[8];lat=round(float(row[4]),5);lng=round(float(row[5]),5);pop=int(row[14])
    assert -90<=lat<=90 and -180<=lng<=180 and re.fullmatch('[A-Z]{2}',country) and pop>=0
    aliases=[]
    if ascii_name!=name:aliases.append(ascii_name)
    # Keep the Cyrillic names for search, plus a few Latin variants in
    # ex-Soviet countries. Do not label ambiguous alternative names as current.
    alt=[a for a in row[3].split(',') if a and len(a)<=100 and a not in (name,ascii_name)]
    aliases+=list(dict.fromkeys(a for a in alt if re.match(r'^[А-Яа-яЁё]',a)))[:8]
    if country in ('RU','BY','KZ','KG','UZ','AM','AZ','GE','MD','UA','TJ','TM'):
        aliases+=list(dict.fromkeys(a for a in alt if re.fullmatch(r'[A-Za-z][A-Za-z .\-]{2,60}',a)))[:8]
    rows.append([id,name,country,lat,lng,pop,list(dict.fromkeys(aliases))])
rows.sort(key=lambda r:(-r[5],r[0]))
out=root/'public/data/map-cities-v1.json'
data=(json.dumps({'source':'GeoNames cities15000','license':'CC BY 4.0','sourceSha256':sha,'cities':rows},ensure_ascii=False,separators=(',',':'))+'\n').encode()
if len(sys.argv)>2 and sys.argv[2]=='--check':assert out.read_bytes()==data
else:out.write_bytes(data)
print(len(rows),len(data),hashlib.sha256(data).hexdigest())
