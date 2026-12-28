#!/usr/bin/env python3
"""Offline first-pass audit. Never treats incomplete rows as ready recipes.
Source-specific mappings reviewed against pinned USDA food_portion.csv.
Invoked with the official SR Legacy archive and optional candidate report path.
"""
import ast
import collections
import csv
import hashlib
import io
import json
import re
from pathlib import Path
import sys
import unicodedata
import zipfile
from decimal import Decimal

ROOT = Path(__file__).resolve().parents[2]
ARCHIVE_SHA = 'b80817294b8850530aaedf2e515c02593b1824f763a0ff356e5c2081643e6fd0'
RECIPES_SHA = '393d236a6e1fa70ac069203fe6b8aa4be25a916df2d452085fefe81b70df4b8d'
TABLE = Path(__file__).with_name('weights.tsv')

def check(path, sha):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != sha:
        raise ValueError(f'Unexpected pinned input hash: {path.name}')
    return raw

def csv_table(archive, name):
    paths = [x for x in archive.namelist() if x.endswith('/' + name + '.csv')]
    if len(paths) != 1:
        raise ValueError('Ambiguous source table: ' + name)
    return list(csv.DictReader(io.TextIOWrapper(archive.open(paths[0]), encoding='utf-8')))

def normalize_name(name):
    return ' '.join(unicodedata.normalize('NFC',name).casefold().replace('ё','е').split())

def catalogue_index():
    # Build-time audit of the checked-in reviewed initial catalogue definitions.
    # Runtime catalogue may be user-edited; final importer must revalidate.
    rows = {}
    for line in (ROOT/'src/infrastructure/catalogue/seed.ts').read_text().splitlines():
        if line.strip().startswith("['"):
            slug,name,category,unit,*aliases = ast.literal_eval(line.strip().removesuffix(','))
            rows[slug] = {'id':'seed:'+slug,'name':name,'unit':unit,'aliases':aliases,'fdcId':None}
    for line in (ROOT/'scripts/usda-selection.tsv').read_text().splitlines():
        if not line.strip() or line.startswith('#'):
            continue
        slug, fdc, name, category, unit, aliases = [v.strip() for v in line.split('|')]
        if slug in rows:
            rows[slug]['fdcId'] = fdc
        else:
            assert name and unit
            rows[slug] = {'id':'seed:'+slug,'name':name,'unit':unit,'aliases':[x.strip() for x in aliases.split(',') if x.strip()],'fdcId':fdc}
    index = collections.defaultdict(list)
    for item in rows.values():
        for name in set(normalize_name(n) for n in [item['name'],*item['aliases']]):
            index[name].append(item)
    return index

def main():
    if len(sys.argv) not in (2, 3):
        raise SystemExit('audit.py /path/to/official-sr-legacy.zip [candidate-report.json]')
    src = json.loads(check(ROOT / 'public/data/unitools-recipes-v2.json', RECIPES_SHA))
    archive = zipfile.ZipFile(io.BytesIO(check(Path(sys.argv[1]), ARCHIVE_SHA)))
    foods = {r['fdc_id']: r for r in csv_table(archive, 'food')}
    portions = {r['id']: r for r in csv_table(archive, 'food_portion')}
    weights = {}
    for row in csv.reader((line for line in TABLE.read_text().splitlines() if not line.startswith('#') and line.strip()), delimiter='|'):
        sid, name, unit, fdc, pid, basis, note = row
        key = (sid, name, unit)
        if key in weights:
            raise ValueError('Duplicate weight mapping: ' + str(key))
        p = portions[pid]
        if p['fdc_id'] != fdc or foods[fdc]['data_type'] != 'sr_legacy_food':
            raise ValueError('Incorrect source portion: ' + pid)
        amount, grams = Decimal(p['amount']), Decimal(p['gram_weight'])
        if amount <= 0 or grams <= 0:
            raise ValueError('Invalid source quantity')
        # Explicit volume-ratio derivations use the same food and a
        # reviewed source measure; 240 ml/cup, 15 ml/tbsp, 5 ml/tsp.
        ratios = {'cupToTbsp':16,'cupToTsp':48,'tspToTbsp':Decimal(1)/3,'tbspToTsp':3}
        factor=ratios.get(basis,1)
        if basis.startswith('cupTo') and not p['modifier'].startswith('cup'):
            raise ValueError('Conversion requires a cup portion')
        if basis=='tspToTbsp' and not p['modifier'].startswith('tsp'):
            raise ValueError('Conversion requires a teaspoon portion')
        if basis=='tbspToTsp' and not (p['modifier'].startswith('tbsp') or p['modifier'].startswith('tablespoon')):
            raise ValueError('Conversion requires a tablespoon portion')
        weights[key] = (grams/amount/factor, {'fdcId':fdc,'portionId':pid,'food':foods[fdc]['description'],'modifier':p['modifier'],'portionAmount':str(amount),'portionGrams':str(grams),'assumption':basis,'note':note})
    totals, unresolved, match_totals = collections.Counter(), collections.Counter(), collections.Counter()
    index_by_name=catalogue_index()
    candidates = []
    exact_units = {'g': ('g', 1), 'kg': ('g', 1000), 'ml': ('ml', 1), 'l': ('ml', 1000)}
    for recipe in src['recipes']:
        for index, ingredient in enumerate(recipe['ingredients']):
            qty, unit, sid, name = ingredient['quantity'], ingredient['unit'], ingredient['id'], ingredient['name']['en']
            key = sid, name, unit
            item = {'slug':recipe['slug'],'row':index,'source':ingredient,'quantity':None,'unit':None,'status':'unresolved','evidence':None}
            if qty is None and unit == 'toTaste':
                item['status'] = 'instructionOnly'
            elif qty is not None and unit in exact_units:
                normalized, scale = exact_units[unit]
                item.update(status='exactUnit', quantity=str(Decimal(str(qty))*scale), unit=normalized)
            elif qty is not None and key in weights:
                amount, proof = weights[key]
                note = (ingredient.get('note') or {}).get('en','').lower()
                # No serving-size conversion across explicitly different sizes
                # or edible forms. These are candidates for human review only.
                ambiguous = (
                    (proof['assumption'] in ('medium', 'large') and re.search(r'\b(?:small|large|medium|baby|mini|jumbo|whole head|bunch)\b', note))
                    or (sid in ('lemon', 'lime') and re.search(r'\b(?:juice|juiced|zest|zested|rind|peel)\b', note))
                    or (sid in ('egg','eggs') and re.search(r'\b(?:hard.boiled|boiled|fried|poached)\b', note))
                    or (sid == 'celery' and re.search(r'\b(?:bunch|head|root)\b', note))
                )
                if ambiguous:
                    unresolved[key] += 1
                else:
                    item.update(status='estimatedMeasure', quantity=str(Decimal(str(qty))*amount), unit='g', evidence=proof)
            else:
                unresolved[key] += 1
            matches=index_by_name.get(normalize_name(ingredient['name']['ru']),[])
            item['catalogueCandidates']=matches
            if len(matches)==0:
                item['catalogueStatus']='unmatched'
            elif len(matches)>1:
                item['catalogueStatus']='ambiguous'
            elif item['unit'] is None:
                item['catalogueStatus']='unitUnresolved'
            elif matches[0]['unit']!=item['unit']:
                item['catalogueStatus']='baseMismatch'
            elif item['evidence'] and matches[0]['fdcId']!=item['evidence']['fdcId']:
                item['catalogueStatus']='evidenceMismatch'
            else:
                item['catalogueStatus']='candidateExact'
            totals[item['status']] += 1
            match_totals[item['catalogueStatus']] += 1
            candidates.append(item)
    assert len(src['recipes']) == 501 and len(candidates) == 5404
    result = {'format':'more-food.starter-normalization.audit.v1','sourceSha256':RECIPES_SHA,'weightArchiveSha256':ARCHIVE_SHA,
              'recipes':len(src['recipes']),'rows':len(candidates),'coverage':dict(totals),'catalogueCoverage':dict(match_totals),
              'unresolvedByFrequency':[{'id':k[0],'name':k[1],'unit':k[2],'rows':n} for k,n in unresolved.most_common()],'rowsData':candidates}
    if len(sys.argv) == 3:
        Path(sys.argv[2]).write_text(json.dumps(result,ensure_ascii=False,separators=(',',':'))+'\n')
    print(json.dumps({k:v for k,v in result.items() if k not in ('rowsData','unresolvedByFrequency')},ensure_ascii=False,indent=2))

if __name__ == '__main__':
    main()
