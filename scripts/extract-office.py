"""Read Office/EPUB contents without executing documents or extracting ZIP paths."""
import json, sys, zipfile, re, resource, posixpath, html.entities
from pathlib import PurePosixPath
import xml.etree.ElementTree as ET

resource.setrlimit(resource.RLIMIT_AS, (512 * 1024 * 1024, 512 * 1024 * 1024))
resource.setrlimit(resource.RLIMIT_CPU, (20, 20))
filename, extension = sys.argv[1:3]
warnings, sections = [], []
total_read = 0

def local(tag): return tag.rsplit('}', 1)[-1]

def xml(data):
    encoding = 'utf-16' if data.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig'
    value = data.decode(encoding)
    if '<!ENTITY' in value.upper() or re.search(r'<!DOCTYPE[^>]*\[',value,re.I): raise ValueError('Unsupported XML declaration')
    value = re.sub(r'<!DOCTYPE[^>]*>', '', value, flags=re.I)
    # EPUB XHTML frequently uses named HTML entities without an embedded DTD.
    # Substitute numeric references, retaining XML's five built-in entities.
    value = re.sub(r'&([A-Za-z][A-Za-z0-9]+);', lambda m: f'&#{html.entities.name2codepoint[m[1]]};' if m[1] in html.entities.name2codepoint and m[1] not in ['amp','lt','gt','quot','apos'] else m[0], value)
    return ET.fromstring(value)

try:
    with zipfile.ZipFile(filename) as archive:
        entries = archive.infolist()
        if len(entries) > 2000 or sum(i.file_size for i in entries) > 48 * 1024 * 1024: raise ValueError('Archive exceeds extraction limits')
        for entry in entries:
            if entry.flag_bits & 1 or entry.filename.startswith(('/', '\\')) or '..' in PurePosixPath(entry.filename.replace('\\','/')).parts: raise ValueError('Unsafe archive entry')
        names = {entry.filename for entry in entries}
        def read(name):
            global total_read
            with archive.open(name) as stream: data = stream.read(4 * 1024 * 1024 + 1)
            total_read += len(data)
            if len(data) > 4 * 1024 * 1024 or total_read > 32 * 1024 * 1024: raise ValueError('Content exceeds extraction limits')
            return data
        def add(label, text):
            value = re.sub(r'[ \t]+', ' ', text).strip()
            if value: sections.append({'label': label, 'text': value})
        def relationships(name,base):
            if name not in names: return {}
            return {n.attrib['Id']:posixpath.normpath(posixpath.join(base,n.attrib.get('Target',''))) for n in xml(read(name)) if n.attrib.get('TargetMode')!='External'}
        if extension == '.docx':
            warnings.append('Read document body text and tables. Headers, footers, comments and embedded images were not interpreted.')
            root = xml(read('word/document.xml'))
            for index, paragraph in enumerate((n for n in root.iter() if local(n.tag) == 'p'), 1):
                value = ''.join(n.text or '' for n in paragraph.iter() if local(n.tag) == 't')
                add(f'Paragraph {index}', value)
        elif extension == '.pptx':
            warnings.append('Read slide text in presentation order. Speaker notes, charts and embedded images were not interpreted.')
            slides = sorted([n for n in names if re.fullmatch(r'ppt/slides/slide\d+\.xml', n)], key=lambda n:int(re.search(r'(\d+)\.xml',n)[1]))
            if 'ppt/presentation.xml' in names:
                relations=relationships('ppt/_rels/presentation.xml.rels','ppt')
                ordered=[relations.get(next((v for k,v in n.attrib.items() if local(k)=='id' and k.startswith('{')),'')) for n in xml(read('ppt/presentation.xml')).iter() if local(n.tag)=='sldId']
                if ordered and all(n in names for n in ordered):slides=ordered
            if len(slides) > 100: warnings.append('Only the first 100 slides were read.')
            for number,name in enumerate(slides[:100],1):
                add(f'Slide {number}', '\n'.join(n.text or '' for n in xml(read(name)).iter() if local(n.tag) == 't'))
        elif extension == '.xlsx':
            warnings.append('Read cell text and cached values. Formulas were not executed; charts, images and formatting were not interpreted.')
            strings = []
            if 'xl/sharedStrings.xml' in names:
                strings = [''.join(n.text or '' for n in item.iter() if local(n.tag) == 't') for item in xml(read('xl/sharedStrings.xml'))]
            sheet_names = []; ordered_sheets=[]
            if 'xl/workbook.xml' in names:
                workbook=xml(read('xl/workbook.xml'));sheet_nodes=[n for n in workbook.iter() if local(n.tag)=='sheet'];sheet_names=[n.attrib.get('name','Sheet') for n in sheet_nodes]
                relations=relationships('xl/_rels/workbook.xml.rels','xl')
                ordered_sheets=[relations.get(next((v for k,v in n.attrib.items() if local(k)=='id' and k.startswith('{')),'')) for n in sheet_nodes]
            sheets = sorted([n for n in names if re.fullmatch(r'xl/worksheets/sheet\d+\.xml',n)],key=lambda n:int(re.search(r'(\d+)\.xml',n)[1]))
            if ordered_sheets and all(n in names for n in ordered_sheets):sheets=ordered_sheets
            if len(sheets)>20: warnings.append('Only the first 20 worksheets were read.')
            for index,name in enumerate(sheets[:20]):
                rows = [n for n in xml(read(name)).iter() if local(n.tag) == 'row']
                if len(rows)>300: warnings.append(f'{sheet_names[index] if index<len(sheet_names) else name}: only the first 300 rows were read.')
                for row in rows[:300]:
                    cells = []
                    for cell in list(row)[:80]:
                        value = next((n.text or '' for n in cell if local(n.tag)=='v'),'')
                        if cell.attrib.get('t')=='s': value = strings[int(value)] if value.isdigit() and int(value)<len(strings) else ''
                        if cell.attrib.get('t')=='inlineStr': value = ''.join(n.text or '' for n in cell.iter() if local(n.tag)=='t')
                        if any(local(n.tag)=='f' for n in cell): value += ' [cached formula result; formula not executed]'
                        if value: cells.append(f"{cell.attrib.get('r','cell')}: {value}")
                    add(f"{sheet_names[index] if index<len(sheet_names) else 'Sheet '+str(index+1)} · row {row.attrib.get('r','?')}", ' | '.join(cells))
        elif extension == '.epub':
            warnings.append('Read ebook text in spine order. Illustrations, audio and interactive content were not interpreted.')
            container = xml(read('META-INF/container.xml'))
            opf_name = next(n.attrib['full-path'] for n in container.iter() if local(n.tag)=='rootfile')
            opf = xml(read(opf_name)); base = PurePosixPath(opf_name).parent
            manifest = {n.attrib['id']:n.attrib.get('href','') for n in opf.iter() if local(n.tag)=='item'}
            chapter_ids = [n.attrib.get('idref') for n in opf.iter() if local(n.tag)=='itemref']
            if len(chapter_ids)>100: warnings.append('Only the first 100 ebook sections were read.')
            for index,key in enumerate(chapter_ids[:100],1):
                name = str(base / manifest.get(key,''))
                if name not in names: warnings.append(f'Ebook section {index} could not be read.'); continue
                root = xml(read(name))
                for element in list(root.iter()):
                    for child in list(element):
                        if local(child.tag) in ['script','style']: element.remove(child)
                add(f'Section {index}', ' '.join(root.itertext()))
        else: raise ValueError('Unsupported input')
    if not sections: raise ValueError('No readable content')
    if sum(len(s['text']) for s in sections)>150000: raise ValueError('Extracted text exceeds limit')
    print(json.dumps({'sections':sections,'warnings':warnings},ensure_ascii=False))
except Exception:
    print(json.dumps({'error':'The document could not be safely extracted.'}))
    sys.exit(1)
