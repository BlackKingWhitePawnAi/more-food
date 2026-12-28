#!/usr/bin/env python3
"""Generate the checked-in Foodly starter quantity and ingredient sidecar.
The original pinned recipe JSON remains necessary for titles, steps, provenance
and exact original rows. Never uses source reference calories as calculated nutrition.
"""
import collections
import csv
import io
import zipfile
import hashlib
import json
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unicodedata
from audit import ARCHIVE_SHA,check,csv_table,catalogue_index

ROOT = Path(__file__).resolve().parents[2]
FDC = 'https://fdc.nal.usda.gov/'
NIST = 'https://www.nist.gov/pml/owm/metric-si/metric-kitchen/metric-kitchen-cooking-measurement-equivalencies'
OUT = ROOT/'public/data/starter-normalized-v1.json'
SOURCE = ROOT/'public/data/unitools-recipes-v2.json'

def canon(v):
    return ' '.join(unicodedata.normalize('NFKC',v).casefold().replace('ё','е').split())

def milli(amount):
    result=int((Decimal(str(amount))*1000).quantize(Decimal('1'),rounding=ROUND_HALF_UP))
    if result<=0 or result>10**12:
        raise ValueError('Invalid normalized quantity: '+str(amount))
    return result

def sha(value):
    return hashlib.sha256(value.encode()).hexdigest()[:24]

def food_references(archive):
    z=zipfile.ZipFile(io.BytesIO(check(Path(archive),ARCHIVE_SHA)))
    foods={r['fdc_id']:r for r in csv_table(z,'food')}
    mappings={}
    for row in csv.reader((line for line in Path(__file__).with_name('foods.tsv').read_text().splitlines() if line.strip() and not line.startswith('#')),delimiter='|'):
        sid,name,fdc,assumption=row
        if (sid,name) in mappings or foods[fdc]['data_type']!='sr_legacy_food': raise ValueError('Invalid reviewed food mapping')
        mappings[(sid,name)]=fdc
    nutrients={}
    fields={'1008':'kcal','1003':'proteinG','1004':'fatG','1005':'carbsG'}
    for row in csv_table(z,'food_nutrient'):
        field=fields.get(row['nutrient_id'])
        if field and row['amount']:
            value=float(row['amount'])
            items=nutrients.setdefault(row['fdc_id'],{})
            if field in items and items[field]!=value: raise ValueError('Conflicting USDA nutrient')
            items[field]=value
    return mappings,nutrients

def generate(archive):
    with tempfile.TemporaryDirectory() as tmp:
        path=Path(tmp)/'audit.json'
        subprocess.run([sys.executable,str(Path(__file__).with_name('audit.py')),str(archive),str(path)],check=True,stdout=subprocess.DEVNULL)
        audit=json.loads(path.read_text())
    source=json.loads(SOURCE.read_text())
    food_map,nutrients=food_references(archive)
    catalogue={r['id']:r for group in catalogue_index().values() for r in group}
    by_fdc=collections.defaultdict(list)
    for r in catalogue.values():
        if r['fdcId']: by_fdc[r['fdcId']].append(r)
    by_recipe=collections.defaultdict(list)
    for item in audit['rowsData']:
        by_recipe[item['slug']].append(item)
    defs={}
    recipe_rows=[]
    stats=collections.Counter()
    for recipe in source['recipes']:
        normalized=[]
        for audited in by_recipe[recipe['slug']]:
            row=audited['source']
            i=audited['row']
            if row!=recipe['ingredients'][i]:
                raise ValueError('Provenance mismatch')
            source_unit=row['unit']
            source_qty=row['quantity']
            if source_qty is None or source_unit=='pinch':
                # Neither "to taste" nor a pinch defines a reproducible mass.
                # Keep every original line in instructions, not a zero quantity.
                normalized.append({'row':i,'kind':'note'})
                stats['instructionOnly']+=1
                continue
            assert source_qty is not None
            evidence=audited['evidence']
            preferred=None
            candidate=audited['catalogueCandidates']
            # Preserve already-canonical ingredient unit for literal counts
            # and volumes where possible. The separate source amount remains
            # available, and no existing seed factors are overwritten.
            if source_unit=='piece' and len(candidate)==1 and candidate[0]['unit']=='pcs':
                unit='pcs';amount=source_qty;kind='count';preferred=candidate[0]['id']
            elif audited['status']=='exactUnit':
                unit=audited['unit'];amount=audited['quantity'];kind='metric'
            elif audited['status']=='estimatedMeasure':
                unit='g';amount=audited['quantity'];kind='estimatedMass'
            elif source_unit in ('tsp','tbsp'):
                unit='ml';amount=Decimal(str(source_qty))*(5 if source_unit=='tsp' else 15);kind='estimatedVolume'
            elif source_unit in ('piece','slice','sprig','clove'):
                unit='pcs';amount=source_qty;kind='count'
            else:
                raise ValueError('Unknown source unit: '+source_unit)
            if preferred is None and len(candidate)==1 and candidate[0]['unit']==unit and (not evidence or candidate[0]['fdcId']==evidence['fdcId']):
                # Do not conflate a counted slice/sprig with an entire item.
                if unit!='pcs' or source_unit=='piece':
                    preferred=candidate[0]['id']
            # Independently reviewed food references, unique exact existing
            # seed IDs or actual weight evidence give reference nutrition.
            # The ingredient remains an estimate, not a product label.
            reviewed=food_map.get((row['id'],row['name']['en']))
            if row['id']=='flour' and row['name']['en']=='Flour' and 'gluten-free' in recipe['diets']:
                reviewed=None
            fdc=reviewed or (candidate[0]['fdcId'] if len(candidate)==1 else None) or (evidence['fdcId'] if evidence else None)
            if fdc and evidence and fdc!=evidence['fdcId']:
                fdc=None
            # A proxy reference does not identify the real variety (oil,
            # generic flour/meat/dairy). Keep its own ingredient definition.
            proxy=row['name']['en'] in {'Vegetable oil','Neutral oil','Oil for frying','Flour','Minced beef','Minced pork','Warm milk','Peas','Yoghurt','Soured cream','Peanut butter'}
            if fdc and not preferred and not proxy:
                compatible=[r for r in by_fdc[fdc] if r['unit']==unit]
                if len(compatible)==1: preferred=compatible[0]['id']
            nutrition=None
            if fdc and fdc in nutrients:
                n=nutrients[fdc]
                nutrition={'basis':'per100g',**{key:n.get(key) for key in ('kcal','proteinG','fatG','carbsG')}}
            if fdc and not nutrition: fdc=None
            name=row['name']['ru'].strip()
            form=source_unit if unit=='pcs' and source_unit!='piece' else unit
            if unit=='pcs' and source_unit in ('slice','sprig','clove'):
                name += {'slice':' (ломтики)','sprig':' (веточки)','clove':' (зубчики)'}[source_unit]
            # For a volume-based fallback use a deliberately distinct name
            # so a weight-based inventory or nutrition is never silently used.
            if unit=='ml':
                name += ' (по объёму)'
            key='seed:starter-'+sha('|'.join([row['id'],canon(row['name']['en']),canon(row['name']['ru']),form]))
            definition={'id':key,'name':name,'sourceName':row['name']['ru'].strip(),'unit':unit,'preferredId':preferred,'preferredName':catalogue[preferred]['name'] if preferred else None,'fdcId':fdc,'nutrition':nutrition}
            # Same source concept+unit never maps to different preferred IDs.
            # An ambiguity removes the preferred link rather than replacing it.
            old=defs.get(key)
            if old is not None and old['name']!=name:
                # Only typographic case variants allowed; choose first spelling.
                if canon(old['name'])!=canon(name): raise ValueError('Definition name collision: '+key)
                definition['name']=old['name']
            if old is not None and old['preferredId']!=preferred:
                definition['preferredId']=None;definition['preferredName']=None
            if old is not None and old['fdcId']!=fdc:
                # Do not let one differently-described row assign nutrients
                # to every use of a shared source concept.
                definition['fdcId']=None;definition['nutrition']=None
            defs[key]=definition
            result={'row':i,'kind':kind,'ingredientId':key,'milli':milli(amount)}
            if kind=='estimatedMass':
                result['weight']={'fdcId':evidence['fdcId'],'portionId':evidence['portionId'],'assumption':evidence['assumption']}
            normalized.append(result)
            stats[kind]+=1
        if not any(row['kind']!='note' for row in normalized):
            raise ValueError('Recipe has no measured ingredients: '+recipe['slug'])
        recipe_rows.append({'slug':recipe['slug'],'rows':normalized})
    assert len(recipe_rows)==501 and sum(stats.values())==5404
    return {'format':'more-food.starter-normalized.v1','sourceSha256':audit['sourceSha256'],
            'weightArchiveSha256':audit['weightArchiveSha256'],'license':'CC BY-SA 4.0',
            'weightSource':FDC,'volumeSource':NIST,'coverage':dict(sorted(stats.items())),
            'ingredients':sorted(defs.values(),key=lambda d:d['id']),'recipes':recipe_rows}

if __name__=='__main__':
    if len(sys.argv) not in (2,3):
        raise SystemExit('generate.py /path/to/sr-legacy.zip [--check]')
    data=generate(Path(sys.argv[1]))
    raw=(json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n').encode()
    if len(sys.argv)==3:
        if sys.argv[2]!='--check' or OUT.read_bytes()!=raw: raise SystemExit('Generated data differs')
    else:
        OUT.write_bytes(raw)
    print(json.dumps({'recipes':len(data['recipes']),'definitions':len(data['ingredients']),
                      'coverage':data['coverage'],'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()},ensure_ascii=False))
